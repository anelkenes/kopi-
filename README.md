# Копилка

Мини-приложение для Telegram: личная копилка и общие цели по ссылке-приглашению.
Копилка только считает накопления, деньги через неё не проходят.

## Файлы

- `index.html`: экран приложения
- `api/app.js`: сервер (Vercel Function), вход по подписи Telegram
- `vercel.json`: напоминание по воскресеньям в 14:00 UTC

## Запуск на Vercel

1. Импортируй репозиторий на vercel.com/new. Настройки сборки не меняй.
2. Storage: создай Upstash for Redis и подключи к проекту. Переменные `KV_REST_API_URL` и `KV_REST_API_TOKEN` появятся сами.
3. Settings, Environment Variables:
   - `BOT_TOKEN`: токен из @BotFather
   - `CRON_SECRET`: любая длинная случайная строка, нужна для напоминаний
4. Сделай Redeploy.
5. @BotFather: Bot Settings, Configure Mini App, включи и вставь адрес сайта.

Приложение открывается по ссылке `https://t.me/имя_бота?startapp`.

Токен бота не храни в репозитории.
