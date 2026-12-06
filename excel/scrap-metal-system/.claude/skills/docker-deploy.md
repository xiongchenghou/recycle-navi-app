---
name: docker-deploy
description: >
  Docker Composeによるデプロイ構成。PostgreSQL + Spring Boot + Nginxの
  コンテナ化、環境変数設定、本番デプロイ手順。
  Use when: Docker, デプロイ, deploy, 本番環境, production, コンテナ,
  docker-compose, Nginx, 環境構築, サーバー設定.
---

# Docker Compose デプロイ

## 構成概要

```
                    ┌─── Nginx (port 80/443) ───┐
                    │  静的ファイル配信           │
   ユーザー ────→  │  /api/* → backend:8080     │
                    └───────────────────────────┘
                              │
                    ┌─── Spring Boot (8080) ───┐
                    │  REST API                 │
                    │  PDF生成                  │
                    └───────────────────────────┘
                              │
                    ┌─── PostgreSQL (5432) ────┐
                    │  scrapmetaldb            │
                    └──────────────────────────┘
```

## docker-compose.yml

```yaml
version: '3.8'

services:
  db:
    image: postgres:16-alpine
    environment:
      POSTGRES_DB: scrapmetaldb
      POSTGRES_USER: postgres
      POSTGRES_PASSWORD: ${DB_PASSWORD:-postgres}
    volumes:
      - pgdata:/var/lib/postgresql/data
      - ./backend/src/main/resources/schema.sql:/docker-entrypoint-initdb.d/01-schema.sql
    ports:
      - "5432:5432"
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U postgres"]
      interval: 5s
      timeout: 5s
      retries: 5

  backend:
    build:
      context: ./backend
      dockerfile: Dockerfile
    environment:
      SPRING_DATASOURCE_URL: jdbc:postgresql://db:5432/scrapmetaldb
      SPRING_DATASOURCE_USERNAME: postgres
      SPRING_DATASOURCE_PASSWORD: ${DB_PASSWORD:-postgres}
      # 通知設定（必要な場合）
      APP_NOTIFICATION_EMAIL_ENABLED: ${EMAIL_ENABLED:-false}
      APP_NOTIFICATION_LINE_ENABLED: ${LINE_ENABLED:-false}
    ports:
      - "8080:8080"
    depends_on:
      db:
        condition: service_healthy

  frontend:
    build:
      context: ./frontend
      dockerfile: Dockerfile
    ports:
      - "80:80"
    depends_on:
      - backend

volumes:
  pgdata:
```

## Backend Dockerfile

```dockerfile
# backend/Dockerfile
FROM maven:3.9-eclipse-temurin-17 AS build
WORKDIR /app
COPY pom.xml .
RUN mvn dependency:go-offline
COPY src ./src
RUN mvn clean package -DskipTests

FROM eclipse-temurin:17-jre-alpine
WORKDIR /app
COPY --from=build /app/target/scrap-metal-backend-1.0.0.jar app.jar
EXPOSE 8080
ENTRYPOINT ["java", "-jar", "app.jar"]
```

## Frontend Dockerfile

```dockerfile
# frontend/Dockerfile
FROM node:18-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM nginx:alpine
COPY --from=build /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
```

## Nginx設定

```nginx
# frontend/nginx.conf
server {
    listen 80;
    server_name _;
    root /usr/share/nginx/html;
    index index.html;

    # フロントエンド（SPA）
    location / {
        try_files $uri $uri/ /index.html;
    }

    # APIプロキシ
    location /api/ {
        proxy_pass http://backend:8080/api/;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }
}
```

## デプロイ手順

### 初回セットアップ
```bash
# 1. 環境変数設定
cp .env.example .env
# .env を編集（DB_PASSWORD, メール設定等）

# 2. ビルド＆起動
docker-compose up -d --build

# 3. 確認
docker-compose ps        # 全コンテナ running 確認
docker-compose logs -f   # ログ確認
curl http://localhost/api/products  # API確認
```

### 更新デプロイ
```bash
# コード更新後
docker-compose up -d --build backend   # バックエンドのみ再ビルド
docker-compose up -d --build frontend  # フロントエンドのみ再ビルド
```

### データベースバックアップ
```bash
# バックアップ
docker-compose exec db pg_dump -U postgres scrapmetaldb > backup_$(date +%Y%m%d).sql

# リストア
docker-compose exec -T db psql -U postgres scrapmetaldb < backup_20260226.sql
```

## 環境変数一覧

| 変数 | デフォルト | 説明 |
|------|-----------|------|
| `DB_PASSWORD` | postgres | PostgreSQLパスワード |
| `EMAIL_ENABLED` | false | メール通知有効化 |
| `LINE_ENABLED` | false | LINE通知有効化 |
| `GMAIL_USER` | — | Gmailアドレス |
| `GMAIL_PASSWORD` | — | Gmailアプリパスワード |
| `LINE_BOT_TOKEN` | — | LINE Botトークン |
| `LINE_GROUP_ID` | — | LINE送信先グループID |

## 注意事項

- **データ永続化**: `pgdata` ボリュームでDBデータ永続化（`docker-compose down` でもデータ残存）
- **データ完全削除**: `docker-compose down -v` でボリュームも削除
- **日本語フォント**: PDF生成にiText7使用 — コンテナ内に日本語フォント必要な場合あり
- **タイムゾーン**: コンテナに `TZ=Asia/Tokyo` 環境変数追加推奨
- **ヘルスチェック**: PostgreSQL起動完了を待ってからbackend起動（`depends_on` + `healthcheck`）
