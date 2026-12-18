"""Deterministic HTTP/1.1 socket-pair fixture. No DNS, external connections or redirects."""
import http.client
import socket
import threading
import shutil
import subprocess

from cryptography.exceptions import InvalidSignature

from lab import MAX, Reject, digest, eligible, require, version


def overhead(name, size):
    req = f'GET /{name} HTTP/1.1\r\nHost: lab.invalid\r\nConnection: close\r\n\r\n'.encode()
    head = f'HTTP/1.1 200 OK\r\nContent-Length: {size}\r\nConnection: close\r\n\r\n'.encode()
    return req, head


def cost(name, size):
    return size + sum(map(len, overhead(name, size)))


class Wire:
    def __init__(self, fault=None):
        self.counts = {}
        self.fault = fault

    def get(self, name, data, limit):
        require(len(data) <= limit, 'response_size')
        request, head = overhead(name, len(data))
        if name == 'patch' and self.fault == 'corrupt':
            data = data[:-1] + bytes([data[-1] ^ 1])
        if self.fault == 'offline' or (name == 'patch' and self.fault == 'disconnect'):
            data = data[:len(data) // 2]
        client, peer = socket.socketpair()
        client.settimeout(5)
        peer.settimeout(5)

        def serve():
            with peer:
                received = peer.recv(len(request), socket.MSG_WAITALL)
                if received == request:
                    peer.sendall(head)
                    peer.sendall(data)
        thread = threading.Thread(target=serve)
        thread.start()
        try:
            with client:
                client.sendall(request)
                with http.client.HTTPResponse(client) as response:
                    response.begin()
                    require(response.status == 200 and response.length <= limit, 'response')
                    try:
                        body = response.read()
                    except http.client.IncompleteRead as error:
                        self.counts[name] = len(request) + len(head) + len(error.partial)
                        raise Reject('interrupted') from error
                    self.counts[name] = len(request) + len(head) + len(body)
                    return body
        finally:
            thread.join()


def transfer(pair, cache, stage, wire, *, mode='policy', space=None):
    """force is for counterfactual measurement only. Never issue an install command."""
    target, base = pair.target, pair.base
    meta = wire.get('latest', target.manifest, 65536)
    require(digest(meta) == target.identity['manifest'], 'target_metadata')
    standard = wire.counts['latest'] + cost('full', target.identity['size'])
    free = space if space is not None else shutil.disk_usage(stage).free
    require(free >= target.identity['size'] + (8 << 20), 'low_disk')
    reason, decoded = 'no_base', {}
    if (version(base.identity['version'])[:2] == (2, 0)
            and version(target.identity['version']) >= (2, 1, 0)):
        reason = 'bootstrap'
    elif cache is not None and cache.exists():
        if (cache.stat().st_size != base.identity['size']
                or digest(cache.read_bytes()) != base.identity['sha256']):
            reason = 'base_mismatch'
        else:
            try:
                signed = wire.get('policy', pair.meta + pair.sig, 65536 + 64)
                m = pair.authorize(envelope=signed)
                projected = sum(wire.counts.values()) + cost('patch', m['patchSize'])
                if free < target.identity['size'] + m['patchSize'] + (8 << 20):
                    reason = 'patch_space'
                elif mode == 'force' or eligible(projected, standard):
                    patch = wire.get('patch', pair.patch, m['patchSize'])
                    decoded = pair.reconstruct(cache, patch, stage, free)
                    return 'delta', decoded, standard
                else:
                    reason = 'insufficient_savings'
            except (InvalidSignature, Reject, OSError, subprocess.SubprocessError):
                # Only the optional route failed. Full target trust uses independent pins.
                reason = 'patch_failed'
                for name in ('patch', 'reconstructed'):
                    (stage / name).unlink(missing_ok=True)
    # One full attempt. Propagate all errors, never loop back or execute anything.
    dest = stage / 'full'
    with dest.open('xb') as out:
        try:
            out.write(wire.get('full', target.data, target.identity['size']))
            out.close()
            target.check(dest)
        except Exception:
            out.close()
            dest.unlink(missing_ok=True)
            raise
    return reason, decoded, standard
