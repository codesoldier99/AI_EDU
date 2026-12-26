"""Export API contracts offline. This never starts the service or migrates databases."""
import argparse
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
import os

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa

from apps.evaluation.api import create_app


METHODS = {"get", "post", "put", "patch", "delete", "head", "options", "trace"}
PREFIX = "/api/evaluation/"


def export(destination: Path) -> dict[str, int]:
    destination.mkdir(parents=True, exist_ok=True)
    counts = {}
    with TemporaryDirectory(prefix="evaluation-openapi-") as folder:
        scratch = Path(folder)
        public_key = scratch / "issuer.pem"
        private = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        public_key.write_bytes(private.public_key().public_bytes(
            serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo))
        # create_app configures authentication and routes. Its lifespan remains inactive.
        with patch.dict(os.environ, {
            "EV_PUBLIC_KEY_FILE": str(public_key),
            "EV_ISSUER": "https://identity.example.invalid/",
            "EV_AUDIENCE": "aiedu-evaluation",
            "EV_DATABASE_URL": "sqlite:///" + (scratch / "unused.db").as_posix(),
            "EV_DEMO_DATABASE_URL": "",
        }):
            for mode, demo in (("campus", False), ("demo", True)):
                app = create_app(demo, data_dir=scratch / mode)
                spec = app.openapi()
                paths = spec["paths"]
                assert all(path.startswith(PREFIX) for path in paths)
                assert (PREFIX + "signals/preflight" in paths) == (not demo)
                assert (PREFIX + "pilot/preflight" in paths) == (not demo)
                assert (PREFIX + "demo/{identity}" in paths) == demo
                assert (PREFIX + "signals/demo-dispatch" in paths) == demo
                assert app.openapi_url == (PREFIX + "openapi.json" if demo else None)
                name = destination / f"{mode}.openapi.json"
                name.write_text(json.dumps(spec, indent=2, ensure_ascii=False) + "\n",
                                encoding="utf-8")
                counts[mode] = sum(key in METHODS for operations in paths.values() for key in operations)
        assert not list(scratch.rglob("*.db"))
    return counts


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path, help="Directory for the two OpenAPI files")
    args = parser.parse_args()
    for name, count in export(args.destination).items():
        print(f"{name}: {count} API operations")
