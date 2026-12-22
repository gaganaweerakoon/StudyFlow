"""Build the static mobile preview from the approved Pip archive, without rebundling."""
from pathlib import Path
from zipfile import ZipFile

HERE = Path(__file__).resolve().parent


def build(output: Path) -> int:
    with ZipFile(HERE / "pip.zip") as archive:
        files = [item for item in archive.infolist() if not item.is_dir()]
        names = {item.filename for item in files}
        if len(names) != len(files) or not {"index.html", "app.html", "preview.js"} <= names:
            raise ValueError("Expected a complete Pip mobile preview")
        for name in names:
            if Path(name).is_absolute() or ".." in Path(name).parts or "\\" in name:
                raise ValueError(f"Unsafe preview path {name}")
        output.mkdir(parents=True, exist_ok=True)
        if any(output.iterdir()):
            raise FileExistsError("Choose an empty output directory")
        archive.extractall(output)
        for item in files:
            if (output / item.filename).read_bytes() != archive.read(item):
                raise ValueError(f"Preview mismatch in {item.filename}")
        return len(files)


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path, nargs="?", default=HERE / "dist")
    args = parser.parse_args()
    print(f"Verified {build(args.directory)} files in {args.directory}")
