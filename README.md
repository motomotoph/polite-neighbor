# 🏠 Вежливый сосед

Веб-приложение для общения жителей многоквартирного дома.

## Возможности

- 📋 Объявления (создание, редактирование, удаление, фильтрация)
- 🛠 Услуги соседей (с ценой и контактами)
- 💬 Чат в реальном времени (WebSocket)
- 👤 Профиль пользователя со статистикой
- 🔒 Авторизация (JWT + bcrypt)

## Установка и запуск

### Требования
- Node.js >= 18
- MongoDB >= 6

### Шаги

# 1. Клонируем репозиторий
git clone https://github.com/yourname/polite-neighbor.git
cd polite-neighbor

# 2. Устанавливаем зависимости
npm install

# 3. Создаём .env файл
cp .env.example .env
# Редактируем .env — меняем JWT_SECRET и MONGO_URI

# 4. Запускаем MongoDB (если локально)
mongod --dbpath /data/db

# 5. Запускаем приложение
npm run dev       # режим разработки (nodemon)
npm start         # production

# 6. Открываем в браузере
http://localhost:3000

## Структура проекта

polite-neighbor/
├── client/
│   ├── index.html      # SPA разметка
│   ├── style.css       # Стили
│   └── app.js          # Логика фронтенда
├── server/
│   └── server.js       # Express + WebSocket + MongoDB
├── .env                # Переменные окружения
├── .gitignore
├── package.json
└── README.md