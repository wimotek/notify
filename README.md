# notify

轻量级多通道通知与 SMTP 中继分发平台，基于纯 Go 单二进制 + 内嵌前端 SPA 构建，支持多架构 Docker 镜像（`linux/amd64`、`linux/arm64`）及宿主机免 Docker 直接运行。

## 核心特性

- **单二进制轻量化部署**：Go 后端内嵌前端静态资源（`go:embed`），无外部 CGO 依赖，内存占用低。
- **灵活的端口与协议控制**：支持自定义 HTTP / HTTPS 监听端口与绑定地址，并支持按需单独关闭 HTTP 或 HTTPS 端口（内置健康检查自动适配）。
- **自定义运行权限（PUID / GUID）**：默认以 `1000:1000` 非 Root 权限运行，支持通过 `PUID`、`GUID`（或 `PGID`）匹配宿主机目录权限，完全兼容 `read_only: true` 与 `no-new-privileges:true`。
- **零配置存储与可选扩展**：默认内置 SQLite3（WAL 模式 + 每日自动快照备份保留 14 天）与 SQL Cache，安装向导及后台均支持一键测试连接，按需切换 MySQL 与 Redis（支持 `host:port`、`redis://`、`rediss://` TLS、ACL 用户名、密码与 DB 编号）。
- **开箱即用 TLS**：支持只读挂载自定义证书；未挂载时自动在内存生成 ECDSA P-256 自签名证书（关闭 HTTPS 时自动跳过证书初始化）。
- **SMTP 中继池与多通道**：支持故障转移（Failover）、加权轮询（Weighted Round Robin）、最低用量优先（Least Used）及按 UTC 自动重置配额；支持 Webhook 签名推送（带 SSRF 防护）、内置 OIDC 发现端点与 MCP JSON-RPC 2.0 接口。

---

## 快速开始

### 方式一：Docker Compose（推荐）

创建 `docker-compose.yml`（可直接使用仓库根目录的 [`docker-compose.yml`](./docker-compose.yml)）：

```yaml
services:
  notify:
    image: wimotek/notify:latest
    # 可选：从 GHCR 拉取镜像（取消注释并注释上方 Docker Hub 镜像）
    # image: ghcr.io/wimotek/notify:latest
    # 可选：从本地源码构建镜像
    # build:
    #   context: .
    #   dockerfile: Dockerfile
    container_name: notify
    restart: unless-stopped
    ports:
      - "8080:8080"   # HTTP 端口映射（宿主机端口:容器端口；自定义端口或关闭 HTTP 时请同步修改或注释）
      - "8443:8443"   # HTTPS 端口映射（宿主机端口:容器端口；自定义端口或关闭 HTTPS 时请同步修改或注释）
    environment:
      # ---------- 运行权限（默认 1000:1000）----------
      PUID: 1000                      # 运行进程的用户 UID（默认 1000）
      GUID: 1000                      # 运行进程的用户组 GID（默认 1000，同时兼容 PGID）
      # TZ: Asia/Shanghai             # 可选：容器时区（默认 UTC）

      # ---------- 端口自定义与开关 ----------
      NOTIFY_HTTP_PORT: "8080"        # HTTP 监听端口（默认 8080；设为 off 或 0 关闭 HTTP）
      NOTIFY_HTTPS_PORT: "8443"       # HTTPS 监听端口（默认 8443；设为 off 或 0 关闭 HTTPS）
      # NOTIFY_HTTP_ENABLED: "true"   # 可选：设为 false 显式关闭 HTTP 端口
      # NOTIFY_HTTPS_ENABLED: "true"  # 可选：设为 false 显式关闭 HTTPS 端口
      # NOTIFY_HTTP_ADDR: ":8080"     # 可选：自定义 HTTP 监听地址（优先级高于 NOTIFY_HTTP_PORT）
      # NOTIFY_HTTPS_ADDR: ":8443"    # 可选：自定义 HTTPS 监听地址（优先级高于 NOTIFY_HTTPS_PORT）

      # ---------- 数据与证书目录（可选）----------
      # NOTIFY_DATA_DIR: /data        # 可选：数据与自动备份目录（默认 /data）
      # NOTIFY_CERTS_DIR: /certs      # 可选：TLS 证书目录（默认 /certs）

      # ---------- OIDC / 数据库 / Redis（可选）----------
      # NOTIFY_ISSUER_URL: "https://notify.example.com"
      # NOTIFY_DB_DRIVER: "sqlite3"
      # NOTIFY_DB_DSN: "/data/notify.db"
      # NOTIFY_REDIS_ADDR: "redis:6379"       # 支持 host:port、redis:// 或 rediss:// (TLS)
      # NOTIFY_REDIS_USERNAME: ""             # 可选：Redis ACL 用户名
      # NOTIFY_REDIS_PASSWORD: ""             # 可选：Redis 密码
      # NOTIFY_REDIS_DB: "0"                  # 可选：数据库编号（0-15）
      # NOTIFY_REDIS_TLS: "false"             # 可选：显式启用 TLS（rediss:// 自动启用）
    volumes:
      - ./data:/data
      # 可选：只读挂载宿主机 TLS 证书
      # - ./certs:/certs:ro
    security_opt:
      - no-new-privileges:true
    read_only: true
    tmpfs:
      - /tmp
```

启动服务：

```bash
docker compose up -d
```

默认访问地址：
- HTTP：`http://<服务器IP>:8080`
- HTTPS：`https://<服务器IP>:8443`

### 方式二：Docker CLI

```bash
docker run -d \
  --name notify \
  --restart unless-stopped \
  -p 8080:8080 \
  -p 8443:8443 \
  -e PUID=1000 \
  -e GUID=1000 \
  -v ./data:/data \
  --security-opt no-new-privileges:true \
  --read-only \
  --tmpfs /tmp \
  wimotek/notify:latest
```

### 方式三：宿主机直接运行（免 Docker）

从 GitHub Releases 下载对应架构的 `notify-<version>-<arch>.tar.gz` 压缩包并解压：

```bash
tar -xzf notify-*.tar.gz
cd notify-*
chmod +x notify
NOTIFY_DATA_DIR=./data NOTIFY_HTTP_PORT=8080 NOTIFY_HTTPS_PORT=8443 ./notify
```

---

## 端口自定义与关闭端口

`notify` 默认同时监听 HTTP（`:8080`）与 HTTPS（`:8443`）。你可以自由修改端口号、绑定特定网卡 IP，或者关闭其中任意一个端口。

> 注意：HTTP 与 HTTPS **至少需要保留一个开启**；若两者同时关闭，服务会报错退出。容器内置健康检查（`notify -healthcheck`）会自动读取当前生效的端口与协议，无需手动修改健康检查命令。

### 场景 1：自定义端口号

例如将容器内端口改为 HTTP `9080`、HTTPS `9443`：

```yaml
    ports:
      - "9080:9080"
      - "9443:9443"
    environment:
      NOTIFY_HTTP_PORT: "9080"
      NOTIFY_HTTPS_PORT: "9443"
```

### 场景 2：关闭 HTTPS（仅开启 HTTP，推荐搭配 Nginx / Caddy / Traefik 反代）

将 `NOTIFY_HTTPS_PORT` 设为 `off`（或 `0` / `false`，或设置 `NOTIFY_HTTPS_ENABLED: "false"`），并注释 `8443` 端口映射：

```yaml
    ports:
      - "8080:8080"
      # - "8443:8443"
    environment:
      NOTIFY_HTTP_PORT: "8080"
      NOTIFY_HTTPS_PORT: "off"
```

关闭 HTTPS 后，`notify` 会跳过 TLS 证书加载与自签名生成，`/healthz` 中 `tls` 与 `https` 字段将显示为 `"disabled"`。

### 场景 3：关闭 HTTP（仅开启 HTTPS）

将 `NOTIFY_HTTP_PORT` 设为 `off`（或 `0` / `false`，或设置 `NOTIFY_HTTP_ENABLED: "false"`），并注释 `8080` 端口映射：

```yaml
    ports:
      # - "8080:8080"
      - "8443:8443"
    environment:
      NOTIFY_HTTP_PORT: "off"
      NOTIFY_HTTPS_PORT: "8443"
```

### 端口解析优先级

HTTP 与 HTTPS 均遵循以下优先级（以 HTTP 为例）：

1. `NOTIFY_HTTP_ENABLED`：设为 `false` / `0` / `off` / `no` / `disabled` 时直接关闭监听。
2. `NOTIFY_HTTP_ADDR`：自定义完整监听地址（如 `:9080`、`127.0.0.1:9080` 或纯数字 `9080`）；设为 `off` / `0` / `false` / `none` / `disabled` / 空字符串时关闭监听。
3. `NOTIFY_HTTP_PORT`：自定义端口号（如 `9080`）；设为 `off` / `0` / `false` / `none` / `disabled` / 空字符串时关闭监听。
4. 默认值：HTTP 为 `:8080`，HTTPS 为 `:8443`。

---

## 运行权限配置（PUID / GUID）

为避免宿主机挂载目录（如 `./data`）出现权限冲突，`notify` 内置纯 Go 原生降权逻辑（无需外部脚本或 `su-exec`），在以 root 启动时自动修正数据目录属主并切换至目标用户运行：

- 默认值：`PUID=1000`，`GUID=1000`。
- 同时兼容 `GUID` 与 `PGID`（优先级：`GUID` > `PGID` > `1000`）。
- 不修改 `/etc/passwd`，因此完全兼容 `read_only: true` 与 `security_opt: [no-new-privileges:true]`。
- 若使用 `docker run --user <uid>:<gid>` 直接以非 Root 身份启动，程序会自动跳过目录属主修正与降权步骤并直接运行服务。

查看宿主机当前用户的 UID 和 GID：

```bash
id
# 示例输出：uid=1000(ubuntu) gid=1000(ubuntu) ...
```

---

## 环境变量说明

| 变量名 | 默认值 | 可选 | 说明 |
| --- | --- | --- | --- |
| `PUID` | `1000` | 是 | 容器内运行进程的用户 UID（非负整数） |
| `GUID` | `1000` | 是 | 容器内运行进程的用户组 GID（非负整数，优先级高于 `PGID`） |
| `PGID` | `1000` | 是 | `GUID` 的兼容别名；未设置 `GUID` 时生效 |
| `TZ` | `UTC` | 是 | 容器时区，例如 `Asia/Shanghai` |
| `NOTIFY_HTTP_PORT` | `8080` | 是 | HTTP 监听端口；设为 `off` / `0` / `false` / 空值可关闭 HTTP |
| `NOTIFY_HTTPS_PORT` | `8443` | 是 | HTTPS 监听端口；设为 `off` / `0` / `false` / 空值可关闭 HTTPS |
| `NOTIFY_HTTP_ENABLED` | `true` | 是 | HTTP 总开关；设为 `false` / `0` / `off` 关闭 HTTP |
| `NOTIFY_HTTPS_ENABLED` | `true` | 是 | HTTPS 总开关；设为 `false` / `0` / `off` 关闭 HTTPS |
| `NOTIFY_HTTP_ADDR` | *(未设置)* | 是 | HTTP 绑定地址（如 `127.0.0.1:8080` 或 `:9080`），优先级高于 `NOTIFY_HTTP_PORT`；设为 `off` 等值可关闭 |
| `NOTIFY_HTTPS_ADDR` | *(未设置)* | 是 | HTTPS 绑定地址（如 `127.0.0.1:8443` 或 `:9443`），优先级高于 `NOTIFY_HTTPS_PORT`；设为 `off` 等值可关闭 |
| `NOTIFY_DATA_DIR` | `/data` | 是 | 数据目录，存放 SQLite 数据库及 `backups/` 每日自动备份 |
| `NOTIFY_CERTS_DIR` | `/certs` | 是 | TLS 证书目录（只读） |
| `NOTIFY_ISSUER_URL` | `https://notify.local` | 是 | OIDC Discovery 文档对外公布的 Issuer URL |
| `NOTIFY_DB_DRIVER` | `sqlite3` | 是 | 数据库类型：`sqlite3`（默认）或 `mysql` |
| `NOTIFY_DB_DSN` | `/data/notify.db` | 是 | 数据库 DSN（MySQL 示例：`user:pass@tcp(host:3306)/notify?parseTime=true`） |
| `NOTIFY_REDIS_ADDR` | *(未设置)* | 是 | 可选 Redis 地址或连接串（支持 `host:port`、`redis://`、`rediss://` TLS）；留空自动回退 SQL Cache |
| `NOTIFY_REDIS_USERNAME` | *(空)* | 是 | 可选 Redis ACL 用户名（如 Redis 6+ 的 `default`） |
| `NOTIFY_REDIS_PASSWORD` | *(空)* | 是 | 可选 Redis 密码（若连接串已含密码，此项可覆盖） |
| `NOTIFY_REDIS_DB` | `0` | 是 | 可选 Redis 数据库编号（`0`–`15`） |
| `NOTIFY_REDIS_TLS` | `false` | 是 | 设为 `true` 强制启用 TLS 1.2+ 连接（使用 `rediss://` 时自动启用） |

---

## 目录挂载与 TLS 证书

- **`/data`（读写）**：持久化目录，包含 `notify.db` 以及 `backups/` 自动备份文件（每 24 小时备份一次，自动清理超过 14 天的历史备份）。
- **`/certs`（可选，只读 `:ro`）**：自定义 TLS 证书目录，自动按以下顺序匹配文件名对：
  1. `fullchain.pem` + `privkey.pem`
  2. `fullchain` + `prikey`
  3. `cert.pem` + `key.pem`

  若未挂载或目录为空，启用 HTTPS 时会自动在内存中生成有效期 1 年的 ECDSA P-256 自签名证书，不对 `/certs` 进行任何写入。

---

## 健康检查与内置端点

- `GET /healthz`：返回服务状态、数据库驱动、缓存驱动、TLS 模式以及当前 HTTP/HTTPS 监听状态。
  ```json
  {
    "status": "ok",
    "db": "sqlite3",
    "cache": "sql_cache",
    "tls": "self_signed",
    "http": ":8080",
    "https": ":8443"
  }
  ```
- `GET /.well-known/openid-configuration`：返回内置 OIDC Provider Discovery 配置文档。
- CLI 健康检查：`notify -healthcheck`（容器 `HEALTHCHECK` 默认调用，自动探测当前启用的 HTTP 或 HTTPS `/healthz`）。
