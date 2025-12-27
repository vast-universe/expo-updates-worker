# Expo Updates Worker

基于 Cloudflare Worker + R2 的 Expo OTA 更新服务，轻量、低成本、全球边缘加速。

## 特性

- ✅ 完整实现 [Expo Updates Protocol](https://docs.expo.dev/technical-specs/expo-updates-0)
- ✅ Cloudflare R2 存储（S3 兼容，免出口流量费）
- ✅ 全球 300+ 边缘节点，就近响应
- ✅ 代码签名支持（RSA-SHA256）
- ✅ 回滚指令支持
- ✅ Changelog/Release Notes 支持
- ✅ 预计算 hash，高性能

## 快速开始

### 1. 安装依赖

```bash
cd expo-updates-worker
npm install
```

### 2. 配置 wrangler.toml

```toml
name = "expo-updates-worker"
main = "src/index.ts"
account_id = "your-account-id"
compatibility_date = "2025-09-22"

[[r2_buckets]]
binding = "UPDATES_BUCKET"
bucket_name = "your-bucket-name"
```

### 3. 创建 R2 Bucket

```bash
wrangler r2 bucket create your-bucket-name
```

### 4. 部署

```bash
wrangler deploy
```

## 发布更新

### 1. 导出 Expo 项目

```bash
cd your-expo-app
npx expo export
```

### 2. 上传到 R2

```bash
cd expo-updates-worker
node scripts/upload-to-r2.mjs \
  --dist ../your-expo-app/dist \
  --bucket your-bucket-name \
  --app-json ../your-expo-app/app.json
```

### 上传脚本参数

| 参数 | 必填 | 说明 |
|------|------|------|
| `--dist` | ✅ | expo export 输出目录 |
| `--bucket` | ✅ | R2 bucket 名称 |
| `--app-json` | | app.json 路径，默认 `../expo-updates-client/app.json` |
| `--runtime` | | 运行时版本，默认从 app.json 读取 |
| `--ts` | | 时间戳目录名，默认当前时间 |
| `--notes-file` | | CHANGELOG.json 路径 |
| `--dry-run` | | 只打印，不上传 |
| `--local` | | 上传到本地 Miniflare |

## 客户端配置

```json
// app.json
{
  "expo": {
    "runtimeVersion": "1.0.0",
    "updates": {
      "url": "https://your-worker.workers.dev/api/manifest",
      "enabled": true
    }
  }
}
```

## 代码签名（可选）

### 1. 生成密钥

```bash
# 生成私钥
openssl genrsa -out private-key.pem 2048

# 生成证书
openssl req -x509 -new -key private-key.pem -out certificate.pem -days 3650 -subj "/CN=my-app"
```

### 2. 配置 Worker

```bash
wrangler secret put PRIVATE_KEY
# 粘贴 private-key.pem 的完整内容
```

### 3. 配置客户端

```json
// app.json
{
  "expo": {
    "updates": {
      "url": "https://your-worker.workers.dev/api/manifest",
      "codeSigningCertificate": "./code-signing/certificate.pem",
      "codeSigningMetadata": {
        "keyid": "main",
        "alg": "rsa-v1_5-sha256"
      }
    }
  }
}
```

## Changelog 支持

创建 `CHANGELOG.json`：

```json
{
  "1.0.0": {
    "notes": "修复了登录问题",
    "required": false
  },
  "1.1.0": {
    "notes": "新增支付功能",
    "required": true,
    "minAppVersion": "1.0.0"
  }
}
```

上传时会自动提取对应版本的 changelog，客户端可通过 `manifest.extra.releaseNotes` 获取。

## API 端点

### GET /api/manifest

获取更新清单。

**Headers:**
- `expo-platform`: `ios` | `android` (必填)
- `expo-runtime-version`: 运行时版本 (必填)
- `expo-protocol-version`: `0` | `1`，默认 `0`
- `expo-current-update-id`: 当前更新 ID（用于判断是否需要更新）
- `expo-expect-signature`: 请求签名

### GET /api/assets

获取资源文件。

**Query:**
- `asset`: 资源路径 (必填)
- `runtimeVersion`: 运行时版本 (必填)
- `platform`: `ios` | `android` (必填)

## 本地开发

```bash
# 启动本地开发服务器
wrangler dev

# 上传到本地 Miniflare
node scripts/upload-to-r2.mjs --dist ../expo-updates-client/dist --bucket your-bucket --local
```

## R2 目录结构

```
updates/
└── {runtimeVersion}/
    └── {timestamp}/
        ├── metadata.json
        ├── manifest-cache.json  # 预计算的 hash
        ├── expoConfig.json
        ├── changelog.json       # 可选
        ├── bundles/
        │   ├── ios-xxx.js
        │   └── android-xxx.js
        └── assets/
            └── ...
```

## 回滚

创建空的 `rollback` 文件即可触发回滚指令：

```bash
wrangler r2 object put your-bucket/updates/1.0.0/1234567890/rollback --file /dev/null --remote
```

## License

MIT

## 相关链接

- [Expo Updates Protocol 规范](https://docs.expo.dev/technical-specs/expo-updates-0)
- [Cloudflare Workers 文档](https://developers.cloudflare.com/workers/)
- [Cloudflare R2 文档](https://developers.cloudflare.com/r2/)
- [expo-updates 客户端库](https://docs.expo.dev/versions/latest/sdk/updates/)
