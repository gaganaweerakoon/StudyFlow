"""Serve the bundled StudyFlow Pip demo on its own loopback origin."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

if __name__ == "__main__":
    with TemporaryDirectory() as root:
        with ZipFile(Path(__file__).with_name("pip.zip")) as archive:
            archive.extractall(root)
        handler = partial(SimpleHTTPRequestHandler, directory=root)
        with ThreadingHTTPServer(("127.0.0.1", 47831), handler) as server:
            print("Pip demo with sample data at http://127.0.0.1:47831/")
            try:
                server.serve_forever()
            except KeyboardInterrupt:
                pass
