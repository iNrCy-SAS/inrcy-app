Synthetic mail protocol test fixtures only. These certificates and their private
key identify no account, deployment or external service. The test CA is trusted
only inside the local fixture adapters. Nothing is installed in the system trust
store. Production transports always retain certificate verification.

server.pem: CA-signed certificate for mail.fixture.example, valid to December 2036.
self-signed.pem: deliberately untrusted certificate for rejection tests.
server-key.pem: synthetic test server private key; deliberately public fixture.
ca.pem: synthetic CA public certificate. Its private key was never saved.
