# TailEdge database backup job (Railway cron service). Build from the repository root:
#   docker build -f ops/backup/Dockerfile .
# pg_dump must be at least the server's major version (Railway Postgres template: 18).
FROM postgres:18-alpine
# Optional EXTRA_CA_PEM_B64: base64 CA bundle (public certificate) for local builds behind a TLS-intercepting proxy.
# Used for the build only; the original CA bundle is restored afterwards. Empty by default (Railway).
ARG EXTRA_CA_PEM_B64=""
RUN set -e; ca=/etc/ssl/certs/ca-certificates.crt; cp "$ca" /tmp/ca.orig; \
    if [ -n "$EXTRA_CA_PEM_B64" ]; then echo "$EXTRA_CA_PEM_B64" | base64 -d >> "$ca"; fi; \
    apk add --no-cache bash aws-cli coreutils; \
    if [ -n "$EXTRA_CA_PEM_B64" ]; then cp /tmp/ca.orig "$ca"; fi; rm -f /tmp/ca.orig; \
    aws --version && pg_dump --version
COPY ops/backup/backup.sh /usr/local/bin/tailedge-backup
RUN chmod 0755 /usr/local/bin/tailedge-backup
USER postgres
# The image's default entrypoint would start a database server; run the job instead.
ENTRYPOINT ["/usr/local/bin/tailedge-backup"]
