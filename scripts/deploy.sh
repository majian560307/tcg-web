#!/bin/sh
# 部署到 https://app.osmaigc.com/tcg/  （ECS 139.196.187.67:/opt/tcg）
# 用法: sh scripts/deploy.sh
set -e
cd "$(dirname "$0")/.."
KEY=/d/hermes/keys/ecs_osm_ed25519
HOST=root@139.196.187.67
SSH="ssh -i $KEY -o StrictHostKeyChecking=no"

echo "== build"
npm run build

echo "== 备份上一版到 /opt/tcg.prev（回滚: mv /opt/tcg /opt/tcg.bad && mv /opt/tcg.prev /opt/tcg）"
$SSH "$HOST" "rm -rf /opt/tcg.prev && cp -a /opt/tcg /opt/tcg.prev"

echo "== 同步 dist（保留上一版 assets 以便老页面不 404 的代价太大，这里直接镜像）"
rsync -az --delete -e "ssh -i $KEY -o StrictHostKeyChecking=no" dist/ "$HOST":/opt/tcg/

echo "== 权限"
$SSH "$HOST" "chmod -R a+rX /opt/tcg"

echo "== 线上自检"
curl -sS -o /dev/null -w 'index.html  %{http_code}\n' https://app.osmaigc.com/tcg/
curl -sS https://app.osmaigc.com/tcg/ | grep -o 'src="[^"]*assets/index-[^"]*"' | head -1
