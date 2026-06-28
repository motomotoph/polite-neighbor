'use strict';

const express    = require('express');
const http       = require('http');
const path       = require('path');
const cors       = require('cors');
const helmet     = require('helmet');
const rateLimit  = require('express-rate-limit');
const mongoose   = require('mongoose');
const jwt        = require('jsonwebtoken');
const bcrypt     = require('bcryptjs');
const { WebSocketServer, WebSocket } = require('ws');
const url        = require('url');

require('dotenv').config();

/* ─── Константы ─────────────────────────────────────────── */
const PORT       = process.env.PORT       || 3000;
const MONGO_URI  = process.env.MONGO_URI  || 'mongodb://127.0.0.1:27017/polite-neighbor';
const JWT_SECRET = process.env.JWT_SECRET || 'change_me_in_production_secret_key';
const BCRYPT_ROUNDS = 10;
const MAX_MSG_LEN   = 1000;
const HISTORY_LIMIT = 100;

/* ─── Mongoose модели ────────────────────────────────────── */

// Пользователь
const userSchema = new mongoose.Schema({
  name:      { type: String, required: true, trim: true, minlength: 2, maxlength: 100 },
  email:     { type: String, required: true, unique: true, lowercase: true, trim: true },
  password:  { type: String, required: true, minlength: 6 },
  apartment: { type: String, trim: true, maxlength: 20, default: '' },
  phone:     { type: String, trim: true, maxlength: 30, default: '' },
}, { timestamps: true });

userSchema.index({ email: 1 });

const User = mongoose.model('User', userSchema);

// Объявление
const announcementSchema = new mongoose.Schema({
  userId:      { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  title:       { type: String, required: true, trim: true, minlength: 3,  maxlength: 200 },
  description: { type: String, required: true, trim: true, minlength: 10, maxlength: 3000 },
  category:    {
    type: String,
    enum: ['general', 'lost', 'sell', 'event', 'help', 'other'],
    default: 'general',
  },
}, { timestamps: true });

announcementSchema.index({ userId: 1 });
announcementSchema.index({ category: 1 });
announcementSchema.index({ createdAt: -1 });

const Announcement = mongoose.model('Announcement', announcementSchema);

// Услуга
const serviceSchema = new mongoose.Schema({
  userId:      { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  title:       { type: String, required: true, trim: true, minlength: 3,  maxlength: 200 },
  description: { type: String, required: true, trim: true, minlength: 10, maxlength: 3000 },
  category:    {
    type: String,
    enum: ['repair', 'cleaning', 'tutoring', 'delivery', 'beauty', 'it', 'other'],
    default: 'repair',
  },
  price:   { type: String, trim: true, maxlength: 100, default: '' },
  contact: { type: String, trim: true, maxlength: 200, default: '' },
}, { timestamps: true });

serviceSchema.index({ userId: 1 });
serviceSchema.index({ category: 1 });
serviceSchema.index({ createdAt: -1 });

const Service = mongoose.model('Service', serviceSchema);

// Сообщение чата
const messageSchema = new mongoose.Schema({
  userId:   { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  userName: { type: String, required: true },
  text:     { type: String, required: true, trim: true, maxlength: MAX_MSG_LEN },
  type:     { type: String, enum: ['message', 'system'], default: 'message' },
}, { timestamps: true });

messageSchema.index({ createdAt: -1 });

const Message = mongoose.model('Message', messageSchema);

/* ─── Express приложение ─────────────────────────────────── */
const app    = express();
const server = http.createServer(app);

// Безопасность
app.use(helmet({
  contentSecurityPolicy: false, // отключаем для SPA
}));

app.use(cors({
  origin: '*',
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
}));

app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));

// Rate limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 минут
  max:      200,
  message:  { success: false, error: 'Слишком много запросов. Попробуйте позже.' },
  standardHeaders: true,
  legacyHeaders:   false,
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max:      20,
  message:  { success: false, error: 'Слишком много попыток входа. Подождите 15 минут.' },
});

app.use('/api/', limiter);

// Статические файлы
app.use(express.static(path.join(__dirname, '..', 'client')));

/* ─── JWT middleware ─────────────────────────────────────── */
function authMiddleware(req, res, next) {
  const header = req.headers['authorization'];
  if (!header || !header.startsWith('Bearer ')) {
    return res.status(401).json({ success: false, error: 'Токен не предоставлен.' });
  }

  const token = header.slice(7);
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    req.userId    = payload.id;
    req.userName  = payload.name;
    next();
  } catch (err) {
    return res.status(401).json({ success: false, error: 'Неверный или истёкший токен.' });
  }
}

/* ─── Хелпер: форматирование пользователя ───────────────── */
function formatUser(user) {
  return {
    id:        user._id.toString(),
    name:      user.name,
    email:     user.email,
    apartment: user.apartment,
    phone:     user.phone,
    createdAt: user.createdAt,
  };
}

/* ═══════════════════════════════════════════════════════════
   МАРШРУТЫ АВТОРИЗАЦИИ
   ═══════════════════════════════════════════════════════════ */

// Регистрация
app.post('/api/auth/register', authLimiter, async (req, res) => {
  try {
    const { name, email, password, apartment = '', phone = '' } = req.body;

    // Валидация
    if (!name    || name.trim().length    < 2)  return res.json({ success: false, error: 'Имя слишком короткое.' });
    if (!email   || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.json({ success: false, error: 'Некорректный email.' });
    if (!password || password.length      < 6)  return res.json({ success: false, error: 'Пароль слишком короткий.' });

    // Проверяем уникальность email
    const exists = await User.findOne({ email: email.toLowerCase().trim() });
    if (exists) return res.json({ success: false, error: 'Этот email уже зарегистрирован.' });

    // Хешируем пароль
    const hash = await bcrypt.hash(password, BCRYPT_ROUNDS);

    const user = await User.create({
      name:      name.trim(),
      email:     email.toLowerCase().trim(),
      password:  hash,
      apartment: apartment.trim(),
      phone:     phone.trim(),
    });

    const token = jwt.sign(
      { id: user._id.toString(), name: user.name },
      JWT_SECRET,
      { expiresIn: '7d' }
    );

    // Системное сообщение в чат
    await Message.create({
      userId:   user._id,
      userName: 'Система',
      text:     `👋 ${user.name} присоединился к дому!`,
      type:     'system',
    });

    // Оповещаем WS-клиентов
    broadcastSystemMessage(`👋 ${user.name} зарегистрировался в системе!`);

    res.json({ success: true, token, user: formatUser(user) });
  } catch (err) {
    console.error('Register error:', err);
    res.json({ success: false, error: 'Ошибка сервера при регистрации.' });
  }
});

// Вход
app.post('/api/auth/login', authLimiter, async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) return res.json({ success: false, error: 'Заполните все поля.' });

    const user = await User.findOne({ email: email.toLowerCase().trim() });
    if (!user) return res.json({ success: false, error: 'Неверный email или пароль.' });

    const match = await bcrypt.compare(password, user.password);
    if (!match)  return res.json({ success: false, error: 'Неверный email или пароль.' });

    const token = jwt.sign(
      { id: user._id.toString(), name: user.name },
      JWT_SECRET,
      { expiresIn: '7d' }
    );

    res.json({ success: true, token, user: formatUser(user) });
  } catch (err) {
    console.error('Login error:', err);
    res.json({ success: false, error: 'Ошибка сервера при входе.' });
  }
});

/* ═══════════════════════════════════════════════════════════
   МАРШРУТЫ ОБЪЯВЛЕНИЙ
   ═══════════════════════════════════════════════════════════ */

// Получить список
app.get('/api/announcements', authMiddleware, async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit) || 50, 200);
    const my    = req.query.my === 'true';

    const filter = my ? { userId: req.userId } : {};
    const items  = await Announcement
      .find(filter)
      .sort({ createdAt: -1 })
      .limit(limit)
      .populate('userId', 'name email apartment')
      .lean();

    const announcements = items.map(a => ({
      _id:         a._id,
      title:       a.title,
      description: a.description,
      category:    a.category,
      userId:      a.userId?._id?.toString(),
      author: {
        name:      a.userId?.name,
        email:     a.userId?.email,
        apartment: a.userId?.apartment,
      },
      createdAt: a.createdAt,
    }));

    res.json({ success: true, announcements });
  } catch (err) {
    console.error('Get announcements error:', err);
    res.json({ success: false, error: 'Ошибка получения объявлений.' });
  }
});

// Создать
app.post('/api/announcements', authMiddleware, async (req, res) => {
  try {
    const { title, description, category } = req.body;

    if (!title       || title.trim().length       < 3)  return res.json({ success: false, error: 'Заголовок слишком короткий.' });
    if (!description || description.trim().length < 10) return res.json({ success: false, error: 'Описание слишком короткое.' });

    const ann = await Announcement.create({
      userId:      req.userId,
      title:       title.trim(),
      description: description.trim(),
      category:    category || 'general',
    });

    res.json({ success: true, announcement: ann });
  } catch (err) {
    console.error('Create announcement error:', err);
    res.json({ success: false, error: 'Ошибка создания объявления.' });
  }
});

// Обновить
app.put('/api/announcements/:id', authMiddleware, async (req, res) => {
  try {
    const ann = await Announcement.findOne({ _id: req.params.id, userId: req.userId });
    if (!ann) return res.json({ success: false, error: 'Объявление не найдено или нет доступа.' });

    const { title, description, category } = req.body;
    if (title)       ann.title       = title.trim();
    if (description) ann.description = description.trim();
    if (category)    ann.category    = category;

    await ann.save();
    res.json({ success: true, announcement: ann });
  } catch (err) {
    console.error('Update announcement error:', err);
    res.json({ success: false, error: 'Ошибка обновления объявления.' });
  }
});

// Удалить
app.delete('/api/announcements/:id', authMiddleware, async (req, res) => {
  try {
    const ann = await Announcement.findOneAndDelete({ _id: req.params.id, userId: req.userId });
    if (!ann) return res.json({ success: false, error: 'Объявление не найдено или нет доступа.' });
    res.json({ success: true });
  } catch (err) {
    console.error('Delete announcement error:', err);
    res.json({ success: false, error: 'Ошибка удаления объявления.' });
  }
});

/* ═══════════════════════════════════════════════════════════
   МАРШРУТЫ УСЛУГ
   ═══════════════════════════════════════════════════════════ */

app.get('/api/services', authMiddleware, async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit) || 50, 200);
    const my    = req.query.my === 'true';

    const filter = my ? { userId: req.userId } : {};
    const items  = await Service
      .find(filter)
      .sort({ createdAt: -1 })
      .limit(limit)
      .populate('userId', 'name email apartment')
      .lean();

    const services = items.map(s => ({
      _id:         s._id,
      title:       s.title,
      description: s.description,
      category:    s.category,
      price:       s.price,
      contact:     s.contact,
      userId:      s.userId?._id?.toString(),
      author: {
        name:      s.userId?.name,
        email:     s.userId?.email,
        apartment: s.userId?.apartment,
      },
      createdAt: s.createdAt,
    }));

    res.json({ success: true, services });
  } catch (err) {
    console.error('Get services error:', err);
    res.json({ success: false, error: 'Ошибка получения услуг.' });
  }
});

app.post('/api/services', authMiddleware, async (req, res) => {
  try {
    const { title, description, category, price = '', contact = '' } = req.body;

    if (!title       || title.trim().length       < 3)  return res.json({ success: false, error: 'Название слишком короткое.' });
    if (!description || description.trim().length < 10) return res.json({ success: false, error: 'Описание слишком короткое.' });

    const srv = await Service.create({
      userId:      req.userId,
      title:       title.trim(),
      description: description.trim(),
      category:    category || 'repair',
      price:       price.trim(),
      contact:     contact.trim(),
    });

    res.json({ success: true, service: srv });
  } catch (err) {
    console.error('Create service error:', err);
    res.json({ success: false, error: 'Ошибка создания услуги.' });
  }
});

app.put('/api/services/:id', authMiddleware, async (req, res) => {
  try {
    const srv = await Service.findOne({ _id: req.params.id, userId: req.userId });
    if (!srv) return res.json({ success: false, error: 'Услуга не найдена или нет доступа.' });

    const { title, description, category, price, contact } = req.body;
    if (title)       srv.title       = title.trim();
    if (description) srv.description = description.trim();
    if (category)    srv.category    = category;
    if (price  !== undefined) srv.price   = price.trim();
    if (contact !== undefined) srv.contact = contact.trim();

    await srv.save();
    res.json({ success: true, service: srv });
  } catch (err) {
    console.error('Update service error:', err);
    res.json({ success: false, error: 'Ошибка обновления услуги.' });
  }
});

app.delete('/api/services/:id', authMiddleware, async (req, res) => {
  try {
    const srv = await Service.findOneAndDelete({ _id: req.params.id, userId: req.userId });
    if (!srv) return res.json({ success: false, error: 'Услуга не найдена или нет доступа.' });
    res.json({ success: true });
  } catch (err) {
    console.error('Delete service error:', err);
    res.json({ success: false, error: 'Ошибка удаления услуги.' });
  }
});

/* ═══════════════════════════════════════════════════════════
   МАРШРУТЫ ПРОФИЛЯ
   ═══════════════════════════════════════════════════════════ */

app.get('/api/profile/stats', authMiddleware, async (req, res) => {
  try {
    const [announcements, services, messages] = await Promise.all([
      Announcement.countDocuments({ userId: req.userId }),
      Service.countDocuments({ userId: req.userId }),
      Message.countDocuments({ userId: req.userId, type: 'message' }),
    ]);
    res.json({ success: true, stats: { announcements, services, messages } });
  } catch (err) {
    console.error('Profile stats error:', err);
    res.json({ success: false, error: 'Ошибка получения статистики.' });
  }
});

app.put('/api/profile', authMiddleware, async (req, res) => {
  try {
    const { name, apartment = '', phone = '' } = req.body;
    if (!name || name.trim().length < 2) return res.json({ success: false, error: 'Имя слишком короткое.' });

    const user = await User.findByIdAndUpdate(
      req.userId,
      { name: name.trim(), apartment: apartment.trim(), phone: phone.trim() },
      { new: true }
    );

    res.json({ success: true, user: formatUser(user) });
  } catch (err) {
    console.error('Update profile error:', err);
    res.json({ success: false, error: 'Ошибка обновления профиля.' });
  }
});

app.put('/api/profile/password', authMiddleware, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword) return res.json({ success: false, error: 'Заполните все поля.' });
    if (newPassword.length < 6) return res.json({ success: false, error: 'Новый пароль слишком короткий.' });

    const user  = await User.findById(req.userId);
    const match = await bcrypt.compare(currentPassword, user.password);
    if (!match) return res.json({ success: false, error: 'Неверный текущий пароль.' });

    user.password = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
    await user.save();

    res.json({ success: true });
  } catch (err) {
    console.error('Change password error:', err);
    res.json({ success: false, error: 'Ошибка смены пароля.' });
  }
});

app.delete('/api/profile', authMiddleware, async (req, res) => {
  try {
    await Promise.all([
      User.findByIdAndDelete(req.userId),
      Announcement.deleteMany({ userId: req.userId }),
      Service.deleteMany({ userId: req.userId }),
    ]);
    res.json({ success: true });
  } catch (err) {
    console.error('Delete profile error:', err);
    res.json({ success: false, error: 'Ошибка удаления аккаунта.' });
  }
});

/* ═══════════════════════════════════════════════════════════
   МАРШРУТ СТАТИСТИКИ ГЛАВНОЙ
   ═══════════════════════════════════════════════════════════ */

app.get('/api/stats', async (req, res) => {
  try {
    const [users, announcements, services, messages] = await Promise.all([
      User.countDocuments(),
      Announcement.countDocuments(),
      Service.countDocuments(),
      Message.countDocuments({ type: 'message' }),
    ]);
    res.json({ success: true, stats: { users, announcements, services, messages } });
  } catch (err) {
    console.error('Stats error:', err);
    res.json({ success: false, error: 'Ошибка получения статистики.' });
  }
});

/* ═══════════════════════════════════════════════════════════
   WebSocket — ЧАТ
   ═══════════════════════════════════════════════════════════ */

const wss = new WebSocketServer({ server, path: '/ws/chat' });

// Хранилище клиентов: Map<ws, { userId, userName, apartment }>
const wsClients = new Map();

/* Верифицировать токен из query-строки WS */
function verifyWsToken(request) {
  try {
    const { query } = url.parse(request.url, true);
    if (!query.token) return null;
    return jwt.verify(query.token, JWT_SECRET);
  } catch {
    return null;
  }
}

/* Широковещательная рассылка всем подключённым */
function broadcast(data, excludeWs = null) {
  const json = JSON.stringify(data);
  wss.clients.forEach(ws => {
    if (ws !== excludeWs && ws.readyState === WebSocket.OPEN) {
      ws.send(json);
    }
  });
}

/* Рассылка списка онлайн-пользователей */
function broadcastOnlineUsers() {
  const users = [...wsClients.values()].map(c => ({
    name:      c.userName,
    apartment: c.apartment,
  }));
  const json = JSON.stringify({ type: 'online_users', users });
  wss.clients.forEach(ws => {
    if (ws.readyState === WebSocket.OPEN) ws.send(json);
  });
}

/* Системное сообщение всем */
function broadcastSystemMessage(text) {
  broadcast({ type: 'message', text, userName: 'Система', userId: null, type: 'system', createdAt: new Date() });
}

/* Подключение нового клиента */
wss.on('connection', async (ws, request) => {
  const payload = verifyWsToken(request);
  if (!payload) {
    ws.close(4001, 'Unauthorized');
    return;
  }

  // Получаем данные пользователя
  let apartment = '';
  try {
    const user = await User.findById(payload.id).select('apartment').lean();
    apartment  = user?.apartment || '';
  } catch { /* игнорируем */ }

  wsClients.set(ws, {
    userId:    payload.id,
    userName:  payload.name,
    apartment,
  });

  // Отправляем историю новому клиенту
  try {
    const history = await Message
      .find()
      .sort({ createdAt: -1 })
      .limit(HISTORY_LIMIT)
      .lean();

    ws.send(JSON.stringify({
      type:     'history',
      messages: history.reverse().map(m => ({
        _id:       m._id,
        userId:    m.userId?.toString(),
        userName:  m.userName,
        text:      m.text,
        type:      m.type,
        createdAt: m.createdAt,
      })),
    }));
  } catch (err) {
    console.error('History load error:', err);
  }

  // Обновляем список онлайн
  broadcastOnlineUsers();

  // Системное сообщение о входе
  broadcast({
    type:      'message',
    userId:    null,
    userName:  'Система',
    text:      `🟢 ${payload.name} вошёл в чат`,
    msgType:   'system',
    createdAt: new Date(),
  });

  /* ── Входящие сообщения ─────────────────────────────── */
  ws.on('message', async (raw) => {
    let data;
    try {
      data = JSON.parse(raw.toString());
    } catch {
      ws.send(JSON.stringify({ type: 'error', message: 'Неверный формат сообщения.' }));
      return;
    }

    const client = wsClients.get(ws);
    if (!client) return;

    switch (data.type) {
      /* Текстовое сообщение */
      case 'message': {
        const text = (data.text || '').trim();

        if (!text) {
          ws.send(JSON.stringify({ type: 'error', message: 'Сообщение не может быть пустым.' }));
          return;
        }
        if (text.length > MAX_MSG_LEN) {
          ws.send(JSON.stringify({ type: 'error', message: `Максимальная длина сообщения — ${MAX_MSG_LEN} символов.` }));
          return;
        }

        try {
          // Сохраняем в БД
          const saved = await Message.create({
            userId:   client.userId,
            userName: client.userName,
            text,
            type:     'message',
          });

          // Рассылаем всем
          const msgData = {
            type:      'message',
            _id:       saved._id,
            userId:    client.userId,
            userName:  client.userName,
            text:      saved.text,
            createdAt: saved.createdAt,
          };

          broadcast(msgData);
        } catch (err) {
          console.error('Save message error:', err);
          ws.send(JSON.stringify({ type: 'error', message: 'Ошибка сохранения сообщения.' }));
        }
        break;
      }

      /* Индикатор «печатает» */
      case 'typing': {
        broadcast({
          type:     'typing',
          userId:   client.userId,
          userName: client.userName,
        }, ws);
        break;
      }

      /* Индикатор «перестал печатать» */
      case 'stop_typing': {
        broadcast({
          type:   'stop_typing',
          userId: client.userId,
        }, ws);
        break;
      }

      default:
        ws.send(JSON.stringify({ type: 'error', message: 'Неизвестный тип сообщения.' }));
    }
  });

  /* ── Отключение клиента ─────────────────────────────── */
  ws.on('close', () => {
    const client = wsClients.get(ws);
    if (client) {
      // Уведомляем остальных
      broadcast({
        type:      'message',
        userId:    null,
        userName:  'Система',
        text:      `🔴 ${client.userName} покинул чат`,
        msgType:   'system',
        createdAt: new Date(),
      });

      // Останавливаем индикатор печати
      broadcast({
        type:   'stop_typing',
        userId: client.userId,
      });

      wsClients.delete(ws);
      broadcastOnlineUsers();
    }
  });

  /* ── Ошибка соединения ──────────────────────────────── */
  ws.on('error', (err) => {
    console.error('WebSocket client error:', err.message);
    wsClients.delete(ws);
    broadcastOnlineUsers();
  });
});

/* ─── Пинг-понг для поддержания соединений ──────────────── */
const pingInterval = setInterval(() => {
  wss.clients.forEach(ws => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.ping();
    }
  });
}, 30_000);

wss.on('close', () => clearInterval(pingInterval));

/* ═══════════════════════════════════════════════════════════
   SPA — отдаём index.html для всех неизвестных маршрутов
   ═══════════════════════════════════════════════════════════ */
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'client', 'index.html'));
});

/* ═══════════════════════════════════════════════════════════
   ЗАПУСК СЕРВЕРА
   ═══════════════════════════════════════════════════════════ */
async function start() {
  try {
    // Подключаемся к MongoDB
    await mongoose.connect(MONGO_URI, {
      serverSelectionTimeoutMS: 5000,
    });
    console.log('✅ MongoDB подключена:', MONGO_URI);

    // Запускаем HTTP + WS сервер
    server.listen(PORT, () => {
      console.log(`🚀 Сервер запущен: http://localhost:${PORT}`);
      console.log(`🔌 WebSocket:      ws://localhost:${PORT}/ws/chat`);
      console.log(`🌍 Среда:          ${process.env.NODE_ENV || 'development'}`);
    });
  } catch (err) {
    console.error('❌ Ошибка запуска:', err.message);
    process.exit(1);
  }
}

/* Graceful shutdown */
process.on('SIGTERM', async () => {
  console.log('⏹  SIGTERM получен. Завершаем работу...');
  clearInterval(pingInterval);
  wss.close();
  server.close(async () => {
    await mongoose.disconnect();
    console.log('✅ Сервер остановлен.');
    process.exit(0);
  });
});

process.on('SIGINT', async () => {
  console.log('⏹  SIGINT получен. Завершаем работу...');
  clearInterval(pingInterval);
  wss.close();
  server.close(async () => {
    await mongoose.disconnect();
    console.log('✅ Сервер остановлен.');
    process.exit(0);
  });
});

start();