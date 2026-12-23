# Запуск STACK 24/7 в Telegram

Telegram требует **`https://`** адрес для Mini App, а чтобы бот и все столы работали круглосуточно (даже когда твой ПК выключен), сервер нужно вынести на облачный хостинг или VPS.

В проекте уже готовы все конфиги: `Dockerfile`, `railway.json`, `render.yaml`, `ecosystem.config.cjs`.

---

## Шаг 1. Создай бота и получи токен (1 минута)

1. Открой `@BotFather` в Telegram → отправь `/newbot`.
2. Укажи имя (например, `STACK Club`) и username (например, `stack_club_bot`).
3. Скопируй выданный **`BOT_TOKEN`**.
4. Узнай свой Telegram ID (например, через `@userinfobot`) — понадобится для **`ADMIN_TG_IDS`**, чтобы заходить в админку без PIN.
5. *(Опционально)* Если хочешь анонсы крупных заносов, дуэлей и турниров в беседе друзей — добавь бота в группу, сделай его админом/разреши сообщения и получи `GROUP_CHAT_ID` (отрицательное число вида `-1001234567890`).

---

## Шаг 2. Выбери хостинг 24/7

### Вариант А — Railway.app (самый простой, без Linux)
1. Залей папку `stack-casino` в **приватный репозиторий GitHub**.
2. На [railway.com](https://railway.com) нажми **New Project → Deploy from GitHub repo** → выбери репозиторий (Railway сам подхватит `Dockerfile` и `railway.json`).
3. В разделе **Volumes** подключи диск с mount path **`/data`** (чтобы база `casino.db`, балансы и турниры не сбрасывались при обновлениях).
4. В разделе **Networking → Generate Domain** получи готовый `https://...up.railway.app` домен.
5. В разделе **Variables** добавь:
   ```env
   BOT_TOKEN=твой_токен_от_BotFather
   WEBAPP_URL=https://твой-домен.up.railway.app
   ALLOW_DEV_AUTH=false
   ADMIN_TG_IDS=твой_telegram_id
   ADMIN_PIN=придумай_свой_пин
   DB_PATH=/data/casino.db
   GROUP_CHAT_ID=   # опционально
   SESSION_SECRET=длинная_случайная_строка
   ```
6. Сделай **Redeploy** — бот автоматически настроит кнопку **«Играть»** в чате!

### Вариант Б — Render.com
1. Залей папку в приватный GitHub.
2. На [render.com](https://render.com) выбери **New → Blueprint** → укажи репозиторий (подхватится `render.yaml` с диском `/data` и авто-генерацией `SESSION_SECRET`).
3. Укажи `BOT_TOKEN`, `WEBAPP_URL` (выданный `https://...onrender.com`), `ADMIN_TG_IDS`, `ADMIN_PIN`.
   > Важно: на бесплатном тарифе Render сервер засыпает после 15 мин без запросов — для реального бота 24/7 нужен тариф `starter` (или VPS ниже).

### Вариант В — Свой VPS (максимальный контроль, ~$3–5/мес, Ubuntu 24.04)
```bash
# 1. Node.js 24, PM2 и Caddy (авто-HTTPS)
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt install -y nodejs git caddy
sudo npm install -g pm2

# 2. Залей код в /opt/stack-casino и собери
cd /opt/stack-casino
npm run install:all
npm run build

# 3. Создай .env (см. .env.example)
cp .env.example .env
nano .env
# Обязательно укажи: BOT_TOKEN, WEBAPP_URL=https://твой-домен, ALLOW_DEV_AUTH=false, ADMIN_TG_IDS, ADMIN_PIN

# 4. Запусти 24/7 через PM2 (переживает перезагрузки)
pm2 start ecosystem.config.cjs
pm2 save
pm2 startup

# 5. В /etc/caddy/Caddyfile пропиши авто-SSL прокси:
# твой-домен.com {
#     reverse_proxy localhost:3001
# }
sudo systemctl reload caddy
```

---

## Шаг 3. Настройка кнопки в `@BotFather` (по желанию)

Сервер сам вызывает `setChatMenuButton` при старте, но можно дополнительно прописать в `@BotFather`:
- `/setmenubutton` → выбери бота → URL: `https://твой-домен` → текст: `Играть`
- `/newapp` → при желании создать прямую ссылку `t.me/имя_бота/play` для пересылки в беседу друзей!

---

## Быстрая проверка с твоего ПК (пока компьютер включён)

Если хочешь прямо сегодня закинуть друзьям в Telegram без покупки хостинга:
```powershell
# 1. Поставь cloudflared: winget install Cloudflare.cloudflared
# 2. В одном окне запусти туннель:
cloudflared tunnel --url http://localhost:3001
# 3. Скопируй выданный https://....trycloudflare.com в WEBAPP_URL в файле .env,
#    добавь туда же BOT_TOKEN, ADMIN_TG_IDS, ALLOW_DEV_AUTH=false
# 4. Перезапусти сервер:
npm.cmd start
```

---

## Чеклист перед запуском для друзей

- [ ] `ALLOW_DEV_AUTH=false` (никто не зайдёт под чужим ником из браузера)
- [ ] Свой `ADMIN_PIN` и `ADMIN_TG_IDS`
- [ ] Длинный случайный `SESSION_SECRET`
- [ ] Удалён тестовый `server/data/casino.db` (если хочешь стартовать с чистого листа без тестового «Алекса»)
- [ ] `WEBAPP_URL` начинается строго с `https://` и без `/` на конце
