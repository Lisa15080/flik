from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.serialization import (
    Encoding,
    PublicFormat,
    PrivateFormat,
    NoEncryption,
)
import base64

k = ec.generate_private_key(ec.SECP256R1())
for name, data in [
    ("PRIVATE", k.private_bytes(Encoding.DER, PrivateFormat.PKCS8, NoEncryption())),
    (
        "PUBLIC",
        k.public_key().public_bytes(Encoding.X962, PublicFormat.UncompressedPoint),
    ),
]:
    print("VAPID_" + name + "=" + base64.urlsafe_b64encode(data).decode().rstrip("="))
