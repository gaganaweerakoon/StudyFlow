# Windows listener and mobile transport v1

Use an explicitly selected private IPv4 address and a fresh TCP listener port.
Share host and port separately from the invitation. Choose Pair locally first.
Never put a reusable secret into discovery or an invitation. Unknown or legacy
features cannot open a workspace. Keep the old companion on its existing route.

Each message is a four-byte unsigned big-endian byte count followed by exactly
that many bytes of UTF-8 JSON. Reject zero, over 98,304, invalid UTF-8 and
truncation. A read can contain part of a frame or several frames. Never log
wire contents. The handshake order is hello, reply, client proof, client
confirmation, ready per [LAN v1](README.md). Display the host comparison code
as soon as the client proof is verified. Both users confirm before ready. The
six digits never travel in the clear. Cancel prompts when the socket closes.

After ready send one encrypted request at a time. Wait for one encrypted reply
per request. Frames use strictly increasing counters in each direction. Inner
JSON is either a push with kind and operation, or a pull with kind and cursor.
Max request 32 KiB. Example first pull is `{"kind":"pull","cursor":0}`.
The response is `{"status":"page","head":0,"entries":[]}` for a new pair.
Each entry contains sequence, revision and the original operation. Pull up to
16 at once within the 65,536 plaintext byte limit. Continue from the durable
cursor until head. Never skip a gap. Receipt sequence counts commits for this
pair, independent of the cloud. T1 after S1 matches steps 0 and 1 in
[pilot.json](../v1/pilot.json). Replay the same operation ID and digest after
any lost reply. Confirm against the ordered log before removing pending work.

The host and phone write through one pair journal. Only exact peer-authored
operations enter from the socket. Trusted host actions use the same reducer.
No baseline import message exists. A separately approved host preview can copy
verified prerequisite history for these same two devices into the pair journal.
Preserve every original ID and digest. Refuse unknown origins, divergent or
removed prerequisites. Both devices pull after approval. Resolve previously
held dependent edits explicitly. No automatic forwarding between routes.

Close the listener, pending handshakes and live channel on leave, mode change
or revocation. On timeout, lock, sleep or IP change reconnect using fresh keys
and the original pair ID. The reference listener closes idle sockets after two
minutes. Keep independent work and per-pair cursor through reconnection.
The 128-entry pilot limit pauses new writes. Do not prune or silently reset.
