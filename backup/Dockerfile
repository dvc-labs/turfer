# The backup service: pg_dump from Postgres 18, age to encrypt with the
# public key only, and rclone to upload to R2. It waits until Coolify's
# scheduled task runs turfer-backup in it.

# rclone's own image, for its program only.
FROM rclone/rclone:1.76.1@sha256:62dae32d3bf7a5d665b6bdb184ae8a154f94a4ef3481de0172d9f25768166134 AS rclone

FROM postgres:18.7-alpine3.25@sha256:8b91ad9fee480dd9c050dd82285299bd6922db2a7cf19afb00fdb936ec561ce5
# age from the Alpine release that the image above is pinned to. gosu only
# starts a database server as its user, which this image never does. Alpine
# fixed busybox (CVE-2026-124747) before Docker Hub rebuilt the image above;
# once a newer digest has the fix, the upgrade changes nothing.
RUN apk add --no-cache age \
  && apk upgrade --no-cache busybox busybox-binsh ssl_client \
  && rm /usr/local/bin/gosu
COPY --from=rclone /usr/local/bin/rclone /usr/local/bin/rclone
COPY --chmod=0755 turfer-backup /usr/local/bin/turfer-backup
# The user "postgres" of the image. The files above belong to root.
USER 70:70
ENTRYPOINT []
CMD ["sleep", "infinity"]
