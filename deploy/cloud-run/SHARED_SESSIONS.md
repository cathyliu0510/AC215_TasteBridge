# Shared reader sessions

The new remote-reader flow requires a durable PostgreSQL database shared by all backend instances. See [the setup guide](../../docs/remote-readers.md#postgresql-and-deployment).

When deployment is separately authorized, the existing publisher can reference an already configured Secret Manager secret:

```sh
python deploy/cloud-run/deploy.py publish --session-database-secret tastebridge-session-database
```

The secret contains `SESSION_DATABASE_URL`. The existing runtime identity needs secret access, and the database endpoint must already be reachable with the provider's TLS configuration. This flag creates no database, secret, network or IAM grants. Existing secret references are preserved when the flag is omitted on subsequent releases. A SQLite file is rejected in Cloud Run/Kubernetes. No deployment was performed as part of the remote-reader implementation.
