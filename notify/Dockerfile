# syntax=docker/dockerfile:1.7

# Stage 1: Build Frontend SPA
FROM --platform=$BUILDPLATFORM node:22-alpine AS web-builder
WORKDIR /web
COPY web/package*.json ./
RUN npm ci --no-audit --no-fund || npm install --no-audit --no-fund
COPY web/ ./
RUN npm run build

# Stage 2: Build Static Pure-Go Single Binary (with go:embed web/dist)
FROM --platform=$BUILDPLATFORM golang:1.23-alpine AS go-builder
ARG TARGETOS=linux
ARG TARGETARCH=amd64
WORKDIR /src
COPY go.mod go.sum* ./
RUN go mod download || true
COPY . .
COPY --from=web-builder /web/dist ./cmd/notify/web/dist
RUN CGO_ENABLED=0 GOOS=${TARGETOS} GOARCH=${TARGETARCH} \
    go build -trimpath -ldflags="-s -w" -o /out/notify ./cmd/notify

# Stage 3: Minimal Hardened Runtime (Non-Root User, /data RW, /certs RO)
FROM alpine:3.21 AS runtime
RUN apk add --no-cache ca-certificates tzdata \
    && addgroup -g 10001 -S notify \
    && adduser -u 10001 -S -G notify -h /home/notify notify \
    && mkdir -p /data/backups /certs \
    && chown -R 10001:10001 /data \
    && chmod 0750 /data \
    && chmod 0555 /certs

COPY --from=go-builder /out/notify /usr/local/bin/notify

ENV NOTIFY_DATA_DIR=/data \
    NOTIFY_CERTS_DIR=/certs \
    NOTIFY_HTTP_ADDR=:8080 \
    NOTIFY_HTTPS_ADDR=:8443

VOLUME ["/data"]
EXPOSE 8080 8443

USER 10001:10001

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1

ENTRYPOINT ["/usr/local/bin/notify"]
