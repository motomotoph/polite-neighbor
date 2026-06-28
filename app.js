/* ═══════════════════════════════════════════════════════════
   ВЕЖЛИВЫЙ СОСЕД — ПОЛНАЯ ЛОГИКА ФРОНТЕНДА
   ═══════════════════════════════════════════════════════════ */

'use strict';

/* ─── Конфигурация ──────────────────────────────────────── */
const CONFIG = {
  API_BASE:    '/api',
  WS_BASE:     `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/chat`,
  PAGE_SIZE:   9,
  WS_RECONNECT_DELAY:   3000,
  WS_MAX_RECONNECTS:    10,
  TYPING_TIMEOUT:       2000,
  TOAST_DURATION:       4000,
};

/* ─── Глобальное состояние приложения ───────────────────── */
const STATE = {
  // Авторизация
  token:    localStorage.getItem('token') || null,
  user:     JSON.parse(localStorage.getItem('user') || 'null'),

  // Текущая страница
  page: 'home',

  // Объявления
  announcements: {
    list:     [],
    filtered: [],
    page:     1,
    total:    0,
    category: 'all',
    search:   '',
  },

  // Услуги
  services: {
    list:     [],
    filtered: [],
    page:     1,
    total:    0,
    category: 'all',
    search:   '',
  },

  // Чат
  chat: {
    ws:              null,
    connected:       false,
    reconnectCount:  0,
    reconnectTimer:  null,
    typingTimer:     null,
    typingUsers:     new Map(),
    unreadCount:     0,
    messages:        [],
  },
};

/* ═══════════════════════════════════════════════════════════
   API — обёртка над fetch
   ═══════════════════════════════════════════════════════════ */
const API = {
  /* Базовый запрос */
  async request(method, path, body = null) {
    const headers = { 'Content-Type': 'application/json' };
    if (STATE.token) headers['Authorization'] = `Bearer ${STATE.token}`;

    const options = { method, headers };
    if (body) options.body = JSON.stringify(body);

    try {
      const res  = await fetch(`${CONFIG.API_BASE}${path}`, options);
      const data = await res.json();

      // Токен протух — разлогиниваем
      if (res.status === 401) {
        Auth.logout(false);
        Toast.show('error', 'Сессия истекла', 'Пожалуйста, войдите снова.');
        return { success: false, error: 'Сессия истекла' };
      }

      return data;
    } catch (err) {
      console.error(`API Error [${method} ${path}]:`, err);
      return { success: false, error: 'Ошибка соединения с сервером.' };
    }
  },

  get:    (path)        => API.request('GET',    path),
  post:   (path, body)  => API.request('POST',   path, body),
  put:    (path, body)  => API.request('PUT',    path, body),
  delete: (path, body)  => API.request('DELETE', path, body),
};

/* ═══════════════════════════════════════════════════════════
   РОУТЕР — управление страницами SPA
   ═══════════════════════════════════════════════════════════ */
const Router = {
  /* Список страниц требующих авторизации */
  authRequired: ['announcements', 'services', 'chat', 'profile'],

  /* Переход на страницу */
  go(page) {
    // Проверяем авторизацию
    if (this.authRequired.includes(page) && !STATE.token) {
      Toast.show('warning', 'Требуется вход', 'Пожалуйста, войдите в аккаунт.');
      page = 'login';
    }

    // Скрываем все страницы
    document.querySelectorAll('.page').forEach(el => {
      el.classList.remove('page--active');
    });

    // Показываем нужную
    const pageEl = document.getElementById(`page-${page}`);
    if (!pageEl) {
      console.warn(`Страница page-${page} не найдена`);
      return;
    }

    pageEl.classList.add('page--active');
    STATE.page = page;

    // Закрываем мобильное меню
    document.getElementById('navMenu')?.classList.remove('navbar__nav--open');

    // Прокрутка вверх
    window.scrollTo({ top: 0, behavior: 'smooth' });

    // Обработчики при входе на страницу
    this.onPageEnter(page);
  },

  /* Действия при переходе на страницу */
  onPageEnter(page) {
    switch (page) {
      case 'home':          Home.load();           break;
      case 'announcements': Announcements.load();  break;
      case 'services':      Services.load();       break;
      case 'chat':          Chat.connect();        break;
      case 'profile':       Profile.load();        break;
    }
  },
};

/* ═══════════════════════════════════════════════════════════
   NAVBAR — управление навигацией
   ═══════════════════════════════════════════════════════════ */
const Navbar = {
  init() {
    this.updateVisibility();
    this.bindEvents();
  },

  /* Показываем/скрываем кнопки в зависимости от авторизации */
  updateVisibility() {
    const isAuth = !!STATE.token;

    document.querySelectorAll('.nav-btn--guest').forEach(el => {
      el.style.display = isAuth ? 'none' : '';
    });
    document.querySelectorAll('.nav-btn--auth').forEach(el => {
      el.style.display = isAuth ? '' : 'none';
    });

    if (STATE.user) {
      const nameEl = document.getElementById('navUserName');
      if (nameEl) nameEl.textContent = STATE.user.name?.split(' ')[0] || 'Профиль';
    }
  },

  /* Навесить обработчики */
  bindEvents() {
    // Кнопки навигации
    document.querySelectorAll('[data-page]').forEach(btn => {
      btn.addEventListener('click', () => {
        const page = btn.dataset.page;
        Router.go(page);
      });
    });

    // Выход
    document.getElementById('logoutBtn')?.addEventListener('click', () => {
      Auth.logout();
    });

    // Гамбургер меню
    document.getElementById('navBurger')?.addEventListener('click', () => {
      document.getElementById('navMenu')?.classList.toggle('navbar__nav--open');
    });

    // Закрыть меню при клике вне
    document.addEventListener('click', (e) => {
      const nav    = document.getElementById('navMenu');
      const burger = document.getElementById('navBurger');
      if (nav && burger && !nav.contains(e.target) && !burger.contains(e.target)) {
        nav.classList.remove('navbar__nav--open');
      }
    });
  },

  /* Обновить счётчик непрочитанных сообщений чата */
  updateChatBadge(count) {
    const badge = document.getElementById('chatBadge');
    if (!badge) return;
    if (count > 0 && STATE.page !== 'chat') {
      badge.textContent = count > 99 ? '99+' : count;
      badge.style.display = 'flex';
    } else {
      badge.style.display = 'none';
    }
  },
};

/* ═══════════════════════════════════════════════════════════
   АВТОРИЗАЦИЯ
   ═══════════════════════════════════════════════════════════ */
const Auth = {
  init() {
    this.bindLoginForm();
    this.bindRegisterForm();
  },

  /* ── Вход ─────────────────────────────────────────────── */
  bindLoginForm() {
    const form = document.getElementById('loginForm');
    if (!form) return;

    form.addEventListener('submit', async (e) => {
      e.preventDefault();

      const email    = document.getElementById('loginEmail').value.trim();
      const password = document.getElementById('loginPassword').value;

      // Валидация
      let valid = true;
      if (!Validate.email(email)) {
        Validate.showError('loginEmailError', 'Введите корректный email.');
        valid = false;
      } else {
        Validate.clearError('loginEmailError');
      }
      if (!password) {
        Validate.showError('loginPasswordError', 'Введите пароль.');
        valid = false;
      } else {
        Validate.clearError('loginPasswordError');
      }
      if (!valid) return;

      UI.setLoading('loginSubmit', true, '🔑 Входим...');
      this.hideAlert('loginAlert');

      const res = await API.post('/auth/login', { email, password });

      UI.setLoading('loginSubmit', false, '🔑 Войти');

      if (res.success) {
        this.saveSession(res.token, res.user);
        Toast.show('success', 'Добро пожаловать!', `Рады видеть вас, ${res.user.name}!`);
        form.reset();
        Navbar.updateVisibility();
        Router.go('announcements');
      } else {
        this.showAlert('loginAlert', res.error || 'Неверный email или пароль.');
      }
    });
  },

  /* ── Регистрация ──────────────────────────────────────── */
  bindRegisterForm() {
    const form = document.getElementById('registerForm');
    if (!form) return;

    // Индикатор надёжности пароля
    document.getElementById('regPassword')?.addEventListener('input', (e) => {
      Validate.checkPasswordStrength(e.target.value);
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();

      const name            = document.getElementById('regName').value.trim();
      const email           = document.getElementById('regEmail').value.trim();
      const apartment       = document.getElementById('regApartment').value.trim();
      const phone           = document.getElementById('regPhone').value.trim();
      const password        = document.getElementById('regPassword').value;
      const passwordConfirm = document.getElementById('regPasswordConfirm').value;

      // Валидация
      let valid = true;

      if (!name || name.length < 2) {
        Validate.showError('regNameError', 'Имя должно содержать минимум 2 символа.');
        valid = false;
      } else {
        Validate.clearError('regNameError');
      }

      if (!Validate.email(email)) {
        Validate.showError('regEmailError', 'Введите корректный email.');
        valid = false;
      } else {
        Validate.clearError('regEmailError');
      }

      if (!password || password.length < 6) {
        Validate.showError('regPasswordError', 'Пароль должен содержать минимум 6 символов.');
        valid = false;
      } else {
        Validate.clearError('regPasswordError');
      }

      if (password !== passwordConfirm) {
        Validate.showError('regPasswordConfirmError', 'Пароли не совпадают.');
        valid = false;
      } else {
        Validate.clearError('regPasswordConfirmError');
      }

      if (!valid) return;

      UI.setLoading('registerSubmit', true, '✨ Регистрируем...');
      this.hideAlert('registerAlert');

      const res = await API.post('/auth/register', {
        name, email, password, apartment, phone
      });

      UI.setLoading('registerSubmit', false, '✨ Зарегистрироваться');

      if (res.success) {
        this.saveSession(res.token, res.user);
        Toast.show('success', 'Аккаунт создан!', `Добро пожаловать, ${res.user.name}!`);
        form.reset();
        Navbar.updateVisibility();
        Router.go('announcements');
      } else {
        this.showAlert('registerAlert', res.error || 'Ошибка регистрации.');
      }
    });
  },

  /* Сохранить токен и пользователя */
  saveSession(token, user) {
    STATE.token = token;
    STATE.user  = user;
    localStorage.setItem('token', token);
    localStorage.setItem('user',  JSON.stringify(user));
  },

  /* Выйти */
  logout(showToast = true) {
    STATE.token = null;
    STATE.user  = null;
    localStorage.removeItem('token');
    localStorage.removeItem('user');

    // Отключаем чат
    Chat.disconnect();

    Navbar.updateVisibility();

    if (showToast) Toast.show('info', 'До свидания!', 'Вы вышли из аккаунта.');
    Router.go('home');
  },

  showAlert(id, message) {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = message;
    el.className   = 'form-alert form-alert--error';
    el.style.display = 'block';
  },

  hideAlert(id) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  },
};

/* ═══════════════════════════════════════════════════════════
   ГЛАВНАЯ СТРАНИЦА
   ═══════════════════════════════════════════════════════════ */
const Home = {
  async load() {
    const res = await API.get('/stats');
    if (!res.success) return;

    const { users, announcements, services, messages } = res.stats;
    this.animateNumber('statUsers', users);
    this.animateNumber('statAnn',   announcements);
    this.animateNumber('statSrv',   services);
    this.animateNumber('statMsg',   messages);
  },

  /* Плавная анимация счётчиков */
  animateNumber(id, target) {
    const el = document.getElementById(id);
    if (!el) return;

    const duration = 1200;
    const start    = performance.now();
    const startVal = 0;

    const tick = (now) => {
      const elapsed  = now - start;
      const progress = Math.min(elapsed / duration, 1);
      // Функция ease-out
      const eased    = 1 - Math.pow(1 - progress, 3);
      el.textContent = Math.round(startVal + (target - startVal) * eased);
      if (progress < 1) requestAnimationFrame(tick);
    };

    requestAnimationFrame(tick);
  },
};

/* ═══════════════════════════════════════════════════════════
   ОБЪЯВЛЕНИЯ
   ═══════════════════════════════════════════════════════════ */
const Announcements = {
  initialized: false,

  async load() {
    if (!this.initialized) {
      this.bindEvents();
      this.initialized = true;
    }
    await this.fetchAll();
  },

  bindEvents() {
    // Кнопка создать
    document.getElementById('newAnnouncementBtn')?.addEventListener('click', () => {
      this.openModal();
    });

    // Поиск
    let searchTimer;
    document.getElementById('annSearch')?.addEventListener('input', (e) => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        STATE.announcements.search   = e.target.value.trim().toLowerCase();
        STATE.announcements.page     = 1;
        this.renderList();
      }, 300);
    });

    // Фильтр по категории
    document.getElementById('annCategoryFilter')?.addEventListener('click', (e) => {
      const tab = e.target.closest('.filter-tab');
      if (!tab) return;

      document.querySelectorAll('#annCategoryFilter .filter-tab').forEach(t => {
        t.classList.remove('filter-tab--active');
      });
      tab.classList.add('filter-tab--active');

      STATE.announcements.category = tab.dataset.category;
      STATE.announcements.page     = 1;
      this.renderList();
    });

    // Пагинация
    document.getElementById('annPrevPage')?.addEventListener('click', () => {
      if (STATE.announcements.page > 1) {
        STATE.announcements.page--;
        this.renderList();
        document.getElementById('page-announcements')?.scrollIntoView({ behavior: 'smooth' });
      }
    });

    document.getElementById('annNextPage')?.addEventListener('click', () => {
      const totalPages = Math.ceil(STATE.announcements.filtered.length / CONFIG.PAGE_SIZE);
      if (STATE.announcements.page < totalPages) {
        STATE.announcements.page++;
        this.renderList();
        document.getElementById('page-announcements')?.scrollIntoView({ behavior: 'smooth' });
      }
    });

    // Форма объявления
    document.getElementById('annFormSubmit')?.addEventListener('click', () => {
      this.submitForm();
    });

    // Счётчик символов описания
    document.getElementById('annDescription')?.addEventListener('input', (e) => {
      const counter = document.getElementById('annDescCounter');
      if (counter) counter.textContent = e.target.value.length;
    });
  },

  /* Загрузить все объявления с сервера */
  async fetchAll() {
    const listEl = document.getElementById('announcementsList');
    if (listEl) {
      listEl.innerHTML = `
        <div class="loading-state">
          <div class="spinner"></div>
          <p>Загрузка объявлений...</p>
        </div>`;
    }

    const res = await API.get('/announcements?limit=200');
    if (!res.success) {
      Toast.show('error', 'Ошибка', 'Не удалось загрузить объявления.');
      return;
    }

    STATE.announcements.list = res.announcements || [];
    STATE.announcements.page = 1;
    this.renderList();
  },

  /* Фильтрация и рендер */
  renderList() {
    const { list, category, search, page } = STATE.announcements;

    // Фильтруем
    let filtered = list.filter(a => {
      const matchCat    = category === 'all' || a.category === category;
      const matchSearch = !search ||
        a.title.toLowerCase().includes(search) ||
        a.description.toLowerCase().includes(search);
      return matchCat && matchSearch;
    });

    STATE.announcements.filtered = filtered;

    // Пагинация
    const totalPages = Math.max(1, Math.ceil(filtered.length / CONFIG.PAGE_SIZE));
    const safePage   = Math.min(page, totalPages);
    STATE.announcements.page = safePage;

    const start  = (safePage - 1) * CONFIG.PAGE_SIZE;
    const sliced = filtered.slice(start, start + CONFIG.PAGE_SIZE);

    // Рендерим карточки
    const listEl = document.getElementById('announcementsList');
    if (!listEl) return;

    if (sliced.length === 0) {
      listEl.innerHTML = `
        <div class="empty-state">
          <div class="empty-state__icon">📋</div>
          <p class="empty-state__title">Объявлений не найдено</p>
          <p class="empty-state__text">
            ${search ? 'Попробуйте изменить запрос поиска.' : 'Будьте первым — создайте объявление!'}
          </p>
        </div>`;
    } else {
      listEl.innerHTML = sliced.map(a => this.renderCard(a)).join('');
      // Навешиваем обработчики кликов на карточки
      listEl.querySelectorAll('.item-card').forEach(card => {
        card.addEventListener('click', (e) => {
          if (e.target.closest('.btn')) return;
          this.openView(card.dataset.id);
        });
      });
      listEl.querySelectorAll('[data-edit-ann]').forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.openModal(btn.dataset.editAnn);
        });
      });
      listEl.querySelectorAll('[data-delete-ann]').forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.confirmDelete(btn.dataset.deleteAnn);
        });
      });
    }

    // Пагинация
    const pagination = document.getElementById('annPagination');
    const pageInfo   = document.getElementById('annPageInfo');
    if (pagination) pagination.style.display = totalPages > 1 ? 'flex' : 'none';
    if (pageInfo)   pageInfo.textContent = `${safePage} / ${totalPages}`;

    // Кнопки пагинации
    const prevBtn = document.getElementById('annPrevPage');
    const nextBtn = document.getElementById('annNextPage');
    if (prevBtn) prevBtn.disabled = safePage <= 1;
    if (nextBtn) nextBtn.disabled = safePage >= totalPages;
  },

  /* HTML карточки объявления */
  renderCard(a) {
    const isOwner  = STATE.user && STATE.user.id === a.userId;
    const initials = UI.getInitials(a.author?.name || 'А');
    const date     = UI.formatDate(a.createdAt);
    const catLabel = UI.getCategoryLabel('ann', a.category);
    const apt      = a.author?.apartment ? `кв. ${a.author.apartment}` : '';

    return `
      <div class="item-card" data-id="${a._id}">
        <div class="item-card__header">
          <span class="item-card__badge badge--${a.category}">${catLabel}</span>
        </div>
        <div class="item-card__body">
          <h3 class="item-card__title">${UI.escapeHtml(a.title)}</h3>
          <p class="item-card__desc">${UI.escapeHtml(a.description)}</p>
        </div>
        <div class="item-card__footer">
          <div class="item-card__author">
            <div class="item-card__avatar">${initials}</div>
            <div class="item-card__author-info">
              <div class="item-card__author-name">${UI.escapeHtml(a.author?.name || 'Житель')}</div>
              ${apt ? `<div class="item-card__author-apt">${apt}</div>` : ''}
            </div>
          </div>
          <span class="item-card__date">${date}</span>
        </div>
        ${isOwner ? `
          <div class="item-card__actions">
            <button class="btn btn--outline btn--sm" data-edit-ann="${a._id}">✏️ Изменить</button>
            <button class="btn btn--danger btn--sm"  data-delete-ann="${a._id}">🗑 Удалить</button>
          </div>` : ''}
      </div>`;
  },

  /* Открыть модалку создания/редактирования */
  openModal(id = null) {
    const titleEl = document.getElementById('modalAnnouncementTitle');
    const submitEl = document.getElementById('annFormSubmit');
    const editIdEl = document.getElementById('annEditId');

    document.getElementById('annTitle').value       = '';
    document.getElementById('annDescription').value = '';
    document.getElementById('annCategory').value    = 'general';
    document.getElementById('annDescCounter').textContent = '0';
    document.getElementById('annTitleError').textContent  = '';
    document.getElementById('annDescError').textContent   = '';
    Auth.hideAlert('annFormAlert');

    if (id) {
      const ann = STATE.announcements.list.find(a => a._id === id);
      if (!ann) return;
      titleEl.textContent  = '✏️ Редактировать объявление';
      submitEl.textContent = '💾 Сохранить изменения';
      editIdEl.value       = id;
      document.getElementById('annTitle').value       = ann.title;
      document.getElementById('annDescription').value = ann.description;
      document.getElementById('annCategory').value    = ann.category;
      document.getElementById('annDescCounter').textContent = ann.description.length;
    } else {
      titleEl.textContent  = '📋 Новое объявление';
      submitEl.textContent = '📋 Опубликовать';
      editIdEl.value       = '';
    }

    Modal.open('modalAnnouncement');
  },

  /* Отправить форму объявления */
  async submitForm() {
    const id          = document.getElementById('annEditId').value;
    const title       = document.getElementById('annTitle').value.trim();
    const description = document.getElementById('annDescription').value.trim();
    const category    = document.getElementById('annCategory').value;

    let valid = true;
    if (!title || title.length < 3) {
      Validate.showError('annTitleError', 'Заголовок должен содержать минимум 3 символа.');
      valid = false;
    } else {
      Validate.clearError('annTitleError');
    }
    if (!description || description.length < 10) {
      Validate.showError('annDescError', 'Описание должно содержать минимум 10 символов.');
      valid = false;
    } else {
      Validate.clearError('annDescError');
    }
    if (!valid) return;

    UI.setLoading('annFormSubmit', true, 'Сохраняем...');
    Auth.hideAlert('annFormAlert');

    const body = { title, description, category };
    const res  = id
      ? await API.put(`/announcements/${id}`, body)
      : await API.post('/announcements', body);

    UI.setLoading('annFormSubmit', false, id ? '💾 Сохранить изменения' : '📋 Опубликовать');

    if (res.success) {
      Toast.show('success', id ? 'Обновлено!' : 'Опубликовано!', 'Объявление сохранено.');
      Modal.close('modalAnnouncement');
      await this.fetchAll();
    } else {
      const alertEl = document.getElementById('annFormAlert');
      if (alertEl) {
        alertEl.textContent  = res.error || 'Ошибка сохранения.';
        alertEl.className    = 'form-alert form-alert--error';
        alertEl.style.display = 'block';
      }
    }
  },

  /* Просмотр объявления */
  openView(id) {
    const ann = STATE.announcements.list.find(a => a._id === id);
    if (!ann) return;

    const isOwner  = STATE.user && STATE.user.id === ann.userId;
    const catLabel = UI.getCategoryLabel('ann', ann.category);
    const initials = UI.getInitials(ann.author?.name || 'А');
    const apt      = ann.author?.apartment ? ` · кв. ${ann.author.apartment}` : '';

    document.getElementById('viewAnnTitle').textContent = ann.title;

    document.getElementById('viewAnnBody').innerHTML = `
      <div class="view-header">
        <span class="item-card__badge badge--${ann.category}">${catLabel}</span>
        <span style="font-size:var(--font-size-xs);color:var(--color-gray-400)">
          ${UI.formatDate(ann.createdAt)}
        </span>
      </div>
      <div class="view-description">${UI.escapeHtml(ann.description)}</div>
      <div class="view-author">
        <div class="view-author__avatar">${initials}</div>
        <div class="view-author__info">
          <div class="view-author__name">${UI.escapeHtml(ann.author?.name || 'Житель')}</div>
          <div class="view-author__details">
            ${UI.escapeHtml(ann.author?.email || '')}${apt}
          </div>
        </div>
      </div>`;

    const footer = document.getElementById('viewAnnFooter');
    footer.innerHTML = '';
    if (isOwner) {
      footer.innerHTML = `
        <button class="btn btn--outline btn--sm" data-close-modal="modalViewAnnouncement">Закрыть</button>
        <button class="btn btn--outline btn--sm" id="viewAnnEdit">✏️ Изменить</button>
        <button class="btn btn--danger btn--sm"  id="viewAnnDelete">🗑 Удалить</button>`;

      document.getElementById('viewAnnEdit')?.addEventListener('click', () => {
        Modal.close('modalViewAnnouncement');
        this.openModal(id);
      });
      document.getElementById('viewAnnDelete')?.addEventListener('click', () => {
        Modal.close('modalViewAnnouncement');
        this.confirmDelete(id);
      });
    } else {
      footer.innerHTML = `
        <button class="btn btn--outline" data-close-modal="modalViewAnnouncement">Закрыть</button>`;
    }

    // Перепривязываем data-close-modal в footer
    footer.querySelectorAll('[data-close-modal]').forEach(btn => {
      btn.addEventListener('click', () => Modal.close(btn.dataset.closeModal));
    });

    Modal.open('modalViewAnnouncement');
  },

  /* Подтверждение удаления */
  confirmDelete(id) {
    Modal.confirm(
      '🗑 Удалить объявление',
      'Вы уверены, что хотите удалить это объявление? Действие необратимо.',
      async () => {
        const res = await API.delete(`/announcements/${id}`);
        if (res.success) {
          Toast.show('success', 'Удалено', 'Объявление удалено.');
          await this.fetchAll();
        } else {
          Toast.show('error', 'Ошибка', res.error || 'Не удалось удалить.');
        }
      }
    );
  },
};

/* ═══════════════════════════════════════════════════════════
   УСЛУГИ
   ═══════════════════════════════════════════════════════════ */
const Services = {
  initialized: false,

  async load() {
    if (!this.initialized) {
      this.bindEvents();
      this.initialized = true;
    }
    await this.fetchAll();
  },

  bindEvents() {
    document.getElementById('newServiceBtn')?.addEventListener('click', () => {
      this.openModal();
    });

    let searchTimer;
    document.getElementById('srvSearch')?.addEventListener('input', (e) => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        STATE.services.search = e.target.value.trim().toLowerCase();
        STATE.services.page   = 1;
        this.renderList();
      }, 300);
    });

    document.getElementById('srvCategoryFilter')?.addEventListener('click', (e) => {
      const tab = e.target.closest('.filter-tab');
      if (!tab) return;

      document.querySelectorAll('#srvCategoryFilter .filter-tab').forEach(t => {
        t.classList.remove('filter-tab--active');
      });
      tab.classList.add('filter-tab--active');

      STATE.services.category = tab.dataset.category;
      STATE.services.page     = 1;
      this.renderList();
    });

    document.getElementById('srvPrevPage')?.addEventListener('click', () => {
      if (STATE.services.page > 1) {
        STATE.services.page--;
        this.renderList();
      }
    });

    document.getElementById('srvNextPage')?.addEventListener('click', () => {
      const totalPages = Math.ceil(STATE.services.filtered.length / CONFIG.PAGE_SIZE);
      if (STATE.services.page < totalPages) {
        STATE.services.page++;
        this.renderList();
      }
    });

    document.getElementById('srvFormSubmit')?.addEventListener('click', () => {
      this.submitForm();
    });

    document.getElementById('srvDescription')?.addEventListener('input', (e) => {
      const counter = document.getElementById('srvDescCounter');
      if (counter) counter.textContent = e.target.value.length;
    });
  },

  async fetchAll() {
    const listEl = document.getElementById('servicesList');
    if (listEl) {
      listEl.innerHTML = `
        <div class="loading-state">
          <div class="spinner"></div>
          <p>Загрузка услуг...</p>
        </div>`;
    }

    const res = await API.get('/services?limit=200');
    if (!res.success) {
      Toast.show('error', 'Ошибка', 'Не удалось загрузить услуги.');
      return;
    }

    STATE.services.list = res.services || [];
    STATE.services.page = 1;
    this.renderList();
  },

  renderList() {
    const { list, category, search, page } = STATE.services;

    let filtered = list.filter(s => {
      const matchCat    = category === 'all' || s.category === category;
      const matchSearch = !search ||
        s.title.toLowerCase().includes(search) ||
        s.description.toLowerCase().includes(search);
      return matchCat && matchSearch;
    });

    STATE.services.filtered = filtered;

    const totalPages = Math.max(1, Math.ceil(filtered.length / CONFIG.PAGE_SIZE));
    const safePage   = Math.min(page, totalPages);
    STATE.services.page = safePage;

    const start  = (safePage - 1) * CONFIG.PAGE_SIZE;
    const sliced = filtered.slice(start, start + CONFIG.PAGE_SIZE);

    const listEl = document.getElementById('servicesList');
    if (!listEl) return;

    if (sliced.length === 0) {
      listEl.innerHTML = `
        <div class="empty-state">
          <div class="empty-state__icon">🛠</div>
          <p class="empty-state__title">Услуг не найдено</p>
          <p class="empty-state__text">
            ${search ? 'Попробуйте изменить запрос поиска.' : 'Предложите свою услугу соседям!'}
          </p>
        </div>`;
    } else {
      listEl.innerHTML = sliced.map(s => this.renderCard(s)).join('');

      listEl.querySelectorAll('.item-card').forEach(card => {
        card.addEventListener('click', (e) => {
          if (e.target.closest('.btn')) return;
          this.openView(card.dataset.id);
        });
      });
      listEl.querySelectorAll('[data-edit-srv]').forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.openModal(btn.dataset.editSrv);
        });
      });
      listEl.querySelectorAll('[data-delete-srv]').forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.confirmDelete(btn.dataset.deleteSrv);
        });
      });
    }

    const pagination = document.getElementById('srvPagination');
    const pageInfo   = document.getElementById('srvPageInfo');
    if (pagination) pagination.style.display = totalPages > 1 ? 'flex' : 'none';
    if (pageInfo)   pageInfo.textContent = `${safePage} / ${totalPages}`;

    const prevBtn = document.getElementById('srvPrevPage');
    const nextBtn = document.getElementById('srvNextPage');
    if (prevBtn) prevBtn.disabled = safePage <= 1;
    if (nextBtn) nextBtn.disabled = safePage >= totalPages;
  },

  renderCard(s) {
    const isOwner  = STATE.user && STATE.user.id === s.userId;
    const initials = UI.getInitials(s.author?.name || 'А');
    const date     = UI.formatDate(s.createdAt);
    const catLabel = UI.getCategoryLabel('srv', s.category);
    const apt      = s.author?.apartment ? `кв. ${s.author.apartment}` : '';

    return `
      <div class="item-card" data-id="${s._id}">
        <div class="item-card__header">
          <span class="item-card__badge badge--${s.category}">${catLabel}</span>
        </div>
        <div class="item-card__body">
          <h3 class="item-card__title">${UI.escapeHtml(s.title)}</h3>
          <p class="item-card__desc">${UI.escapeHtml(s.description)}</p>
          ${s.price ? `<span class="item-card__price">💰 ${UI.escapeHtml(s.price)}</span>` : ''}
        </div>
        <div class="item-card__footer">
          <div class="item-card__author">
            <div class="item-card__avatar">${initials}</div>
            <div class="item-card__author-info">
              <div class="item-card__author-name">${UI.escapeHtml(s.author?.name || 'Житель')}</div>
              ${apt ? `<div class="item-card__author-apt">${apt}</div>` : ''}
            </div>
          </div>
          <span class="item-card__date">${date}</span>
        </div>
        ${isOwner ? `
          <div class="item-card__actions">
            <button class="btn btn--outline btn--sm" data-edit-srv="${s._id}">✏️ Изменить</button>
            <button class="btn btn--danger btn--sm"  data-delete-srv="${s._id}">🗑 Удалить</button>
          </div>` : ''}
      </div>`;
  },

  openModal(id = null) {
    const titleEl  = document.getElementById('modalServiceTitle');
    const submitEl = document.getElementById('srvFormSubmit');
    const editIdEl = document.getElementById('srvEditId');

    document.getElementById('srvTitle').value       = '';
    document.getElementById('srvDescription').value = '';
    document.getElementById('srvCategory').value    = 'repair';
    document.getElementById('srvPrice').value       = '';
    document.getElementById('srvContact').value     = '';
    document.getElementById('srvDescCounter').textContent = '0';
    document.getElementById('srvTitleError').textContent  = '';
    document.getElementById('srvDescError').textContent   = '';
    Auth.hideAlert('srvFormAlert');

    if (id) {
      const srv = STATE.services.list.find(s => s._id === id);
      if (!srv) return;
      titleEl.textContent  = '✏️ Редактировать услугу';
      submitEl.textContent = '💾 Сохранить изменения';
      editIdEl.value       = id;
      document.getElementById('srvTitle').value       = srv.title;
      document.getElementById('srvDescription').value = srv.description;
      document.getElementById('srvCategory').value    = srv.category;
      document.getElementById('srvPrice').value       = srv.price || '';
      document.getElementById('srvContact').value     = srv.contact || '';
      document.getElementById('srvDescCounter').textContent = srv.description.length;
    } else {
      titleEl.textContent  = '🛠 Новая услуга';
      submitEl.textContent = '🛠 Сохранить';
      editIdEl.value       = '';
    }

    Modal.open('modalService');
  },

  async submitForm() {
    const id          = document.getElementById('srvEditId').value;
    const title       = document.getElementById('srvTitle').value.trim();
    const description = document.getElementById('srvDescription').value.trim();
    const category    = document.getElementById('srvCategory').value;
    const price       = document.getElementById('srvPrice').value.trim();
    const contact     = document.getElementById('srvContact').value.trim();

    let valid = true;
    if (!title || title.length < 3) {
      Validate.showError('srvTitleError', 'Название должно содержать минимум 3 символа.');
      valid = false;
    } else {
      Validate.clearError('srvTitleError');
    }
    if (!description || description.length < 10) {
      Validate.showError('srvDescError', 'Описание должно содержать минимум 10 символов.');
      valid = false;
    } else {
      Validate.clearError('srvDescError');
    }
    if (!valid) return;

    UI.setLoading('srvFormSubmit', true, 'Сохраняем...');
    Auth.hideAlert('srvFormAlert');

    const body = { title, description, category, price, contact };
    const res  = id
      ? await API.put(`/services/${id}`, body)
      : await API.post('/services', body);

    UI.setLoading('srvFormSubmit', false, id ? '💾 Сохранить изменения' : '🛠 Сохранить');

    if (res.success) {
      Toast.show('success', id ? 'Обновлено!' : 'Добавлено!', 'Услуга сохранена.');
      Modal.close('modalService');
      await this.fetchAll();
    } else {
      const alertEl = document.getElementById('srvFormAlert');
      if (alertEl) {
        alertEl.textContent   = res.error || 'Ошибка сохранения.';
        alertEl.className     = 'form-alert form-alert--error';
        alertEl.style.display = 'block';
      }
    }
  },

  openView(id) {
    const srv = STATE.services.list.find(s => s._id === id);
    if (!srv) return;

    const isOwner  = STATE.user && STATE.user.id === srv.userId;
    const catLabel = UI.getCategoryLabel('srv', srv.category);
    const initials = UI.getInitials(srv.author?.name || 'А');
    const apt      = srv.author?.apartment ? ` · кв. ${srv.author.apartment}` : '';

    document.getElementById('viewSrvTitle').textContent = srv.title;

    document.getElementById('viewSrvBody').innerHTML = `
      <div class="view-header">
        <span class="item-card__badge badge--${srv.category}">${catLabel}</span>
        <span style="font-size:var(--font-size-xs);color:var(--color-gray-400)">
          ${UI.formatDate(srv.createdAt)}
        </span>
      </div>
      <div class="view-description">${UI.escapeHtml(srv.description)}</div>
      <div class="view-meta">
        ${srv.price ? `
          <div class="view-meta__row">
            <span class="view-meta__label">💰 Цена:</span>
            <span>${UI.escapeHtml(srv.price)}</span>
          </div>` : ''}
        ${srv.contact ? `
          <div class="view-meta__row">
            <span class="view-meta__label">📞 Контакт:</span>
            <span>${UI.escapeHtml(srv.contact)}</span>
          </div>` : ''}
      </div>
      <div class="view-author">
        <div class="view-author__avatar">${initials}</div>
        <div class="view-author__info">
          <div class="view-author__name">${UI.escapeHtml(srv.author?.name || 'Житель')}</div>
          <div class="view-author__details">
            ${UI.escapeHtml(srv.author?.email || '')}${apt}
          </div>
        </div>
      </div>`;

    const footer = document.getElementById('viewSrvFooter');
    footer.innerHTML = '';

    if (isOwner) {
      footer.innerHTML = `
        <button class="btn btn--outline btn--sm" data-close-modal="modalViewService">Закрыть</button>
        <button class="btn btn--outline btn--sm" id="viewSrvEdit">✏️ Изменить</button>
        <button class="btn btn--danger btn--sm"  id="viewSrvDelete">🗑 Удалить</button>`;

      document.getElementById('viewSrvEdit')?.addEventListener('click', () => {
        Modal.close('modalViewService');
        this.openModal(id);
      });
      document.getElementById('viewSrvDelete')?.addEventListener('click', () => {
        Modal.close('modalViewService');
        this.confirmDelete(id);
      });
    } else {
      footer.innerHTML = `
        <button class="btn btn--outline" data-close-modal="modalViewService">Закрыть</button>`;
    }

    footer.querySelectorAll('[data-close-modal]').forEach(btn => {
      btn.addEventListener('click', () => Modal.close(btn.dataset.closeModal));
    });

    Modal.open('modalViewService');
  },

  confirmDelete(id) {
    Modal.confirm(
      '🗑 Удалить услугу',
      'Вы уверены, что хотите удалить эту услугу? Действие необратимо.',
      async () => {
        const res = await API.delete(`/services/${id}`);
        if (res.success) {
          Toast.show('success', 'Удалено', 'Услуга удалена.');
          await this.fetchAll();
        } else {
          Toast.show('error', 'Ошибка', res.error || 'Не удалось удалить.');
        }
      }
    );
  },
};

/* ═══════════════════════════════════════════════════════════
   ЧАТ — WebSocket
   ═══════════════════════════════════════════════════════════ */
const Chat = {
  initialized: false,
  lastDate: null,

  connect() {
    if (!STATE.token) return;
    if (STATE.chat.ws && STATE.chat.ws.readyState === WebSocket.OPEN) {
      this.resetUnread();
      return;
    }

    if (!this.initialized) {
      this.bindEvents();
      this.initialized = true;
    }

    this.resetUnread();
    this.setStatus('connecting');

    // Создаём WebSocket соединение
    const ws = new WebSocket(`${CONFIG.WS_BASE}?token=${STATE.token}`);
    STATE.chat.ws = ws;

    ws.addEventListener('open', () => {
      STATE.chat.connected      = true;
      STATE.chat.reconnectCount = 0;
      this.setStatus('online');

      // Включаем форму
      const input   = document.getElementById('chatInput');
      const sendBtn = document.getElementById('chatSendBtn');
      if (input)   input.disabled   = false;
      if (sendBtn) sendBtn.disabled = false;
    });

    ws.addEventListener('message', (event) => {
      try {
        const msg = JSON.parse(event.data);
        this.handleMessage(msg);
            } catch (e) {
        console.error('Ошибка парсинга WS сообщения:', e);
      }
    });

    ws.addEventListener('close', (event) => {
      STATE.chat.connected = false;
      this.setStatus('offline');

      const input   = document.getElementById('chatInput');
      const sendBtn = document.getElementById('chatSendBtn');
      if (input)   input.disabled   = true;
      if (sendBtn) sendBtn.disabled = true;

      // Переподключение если не намеренное отключение
      if (event.code !== 1000 && STATE.token) {
        this.scheduleReconnect();
      }
    });

    ws.addEventListener('error', (err) => {
      console.error('WebSocket ошибка:', err);
      STATE.chat.connected = false;
      this.setStatus('offline');
    });
  },

  /* Отключиться */
  disconnect() {
    if (STATE.chat.reconnectTimer) {
      clearTimeout(STATE.chat.reconnectTimer);
      STATE.chat.reconnectTimer = null;
    }
    if (STATE.chat.ws) {
      STATE.chat.ws.close(1000, 'logout');
      STATE.chat.ws = null;
    }
    STATE.chat.connected = false;
  },

  /* Переподключение с задержкой */
  scheduleReconnect() {
    if (STATE.chat.reconnectCount >= CONFIG.WS_MAX_RECONNECTS) {
      Toast.show('error', 'Чат недоступен', 'Не удалось подключиться к чату.');
      return;
    }

    STATE.chat.reconnectCount++;
    const delay = CONFIG.WS_RECONNECT_DELAY * Math.min(STATE.chat.reconnectCount, 3);

    STATE.chat.reconnectTimer = setTimeout(() => {
      if (STATE.token && STATE.page === 'chat') {
        this.connect();
      }
    }, delay);
  },

  /* Обработка входящих WS-сообщений */
  handleMessage(msg) {
    switch (msg.type) {
      case 'history':
        this.renderHistory(msg.messages || []);
        break;

      case 'message':
        this.appendMessage(msg);
        if (STATE.page !== 'chat') {
          STATE.chat.unreadCount++;
          Navbar.updateChatBadge(STATE.chat.unreadCount);
        }
        break;

      case 'online_users':
        this.renderOnlineUsers(msg.users || []);
        break;

      case 'typing':
        this.showTyping(msg.userId, msg.userName);
        break;

      case 'stop_typing':
        this.hideTyping(msg.userId);
        break;

      case 'error':
        Toast.show('error', 'Ошибка чата', msg.message || 'Неизвестная ошибка.');
        break;
    }
  },

  /* Навесить обработчики на форму чата */
  bindEvents() {
    const form    = document.getElementById('chatInputForm');
    const input   = document.getElementById('chatInput');
    const sendBtn = document.getElementById('chatSendBtn');

    if (!form || !input) return;

    // Отправка по кнопке
    sendBtn?.addEventListener('click', () => this.sendMessage());

    // Отправка по Enter (Shift+Enter = новая строка)
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        this.sendMessage();
      }
    });

    // Авторасширение textarea и индикатор печати
    input.addEventListener('input', () => {
      // Авторазмер
      input.style.height = 'auto';
      input.style.height = Math.min(input.scrollHeight, 120) + 'px';

      // Счётчик символов
      const len     = input.value.length;
      const counter = document.getElementById('chatCharCount');
      if (counter) {
        counter.textContent = `${len}/1000`;
        counter.className   = 'chat-char-count';
        if (len > 800) counter.classList.add('chat-char-count--warning');
        if (len > 950) counter.classList.add('chat-char-count--danger');
      }

      // Typing индикатор
      this.sendTyping();
    });
  },

  /* Отправить сообщение */
  sendMessage() {
    const input = document.getElementById('chatInput');
    if (!input) return;

    const text = input.value.trim();
    if (!text || text.length > 1000) return;

    if (!STATE.chat.connected) {
      Toast.show('warning', 'Нет соединения', 'Подождите восстановления соединения.');
      return;
    }

    STATE.chat.ws.send(JSON.stringify({ type: 'message', text }));

    // Сбрасываем
    input.value       = '';
    input.style.height = 'auto';
    const counter = document.getElementById('chatCharCount');
    if (counter) {
      counter.textContent = '0/1000';
      counter.className   = 'chat-char-count';
    }

    // Останавливаем индикатор печати
    this.sendStopTyping();
  },

  /* Отправить событие «печатает» */
  sendTyping() {
    if (!STATE.chat.connected) return;

    clearTimeout(STATE.chat.typingTimer);
    STATE.chat.ws.send(JSON.stringify({ type: 'typing' }));

    STATE.chat.typingTimer = setTimeout(() => {
      this.sendStopTyping();
    }, CONFIG.TYPING_TIMEOUT);
  },

  /* Отправить «перестал печатать» */
  sendStopTyping() {
    if (!STATE.chat.connected) return;
    clearTimeout(STATE.chat.typingTimer);
    STATE.chat.ws.send(JSON.stringify({ type: 'stop_typing' }));
  },

  /* Установить статус соединения */
  setStatus(status) {
    const dot  = document.getElementById('chatStatusDot');
    const text = document.getElementById('chatStatusText');
    if (!dot || !text) return;

    dot.className = `chat-status__dot chat-status__dot--${status}`;

    const labels = {
      online:      '🟢 В сети',
      offline:     '🔴 Нет соединения',
      connecting:  '🟡 Подключение...',
    };
    text.textContent = labels[status] || status;
  },

  /* Рендер истории сообщений */
  renderHistory(messages) {
    const container = document.getElementById('chatMessages');
    if (!container) return;

    container.innerHTML = '';
    this.lastDate = null;

    if (messages.length === 0) {
      container.innerHTML = `
        <div class="chat-messages__empty">
          💬 Будьте первым — напишите в чат!
        </div>`;
      return;
    }

    messages.forEach(msg => this.appendMessage(msg, false));
    this.scrollToBottom();
  },

  /* Добавить одно сообщение */
  appendMessage(msg, scroll = true) {
    const container = document.getElementById('chatMessages');
    if (!container) return;

    // Убираем заглушку если есть
    const empty = container.querySelector('.chat-messages__empty');
    if (empty) empty.remove();

    // Разделитель даты
    const msgDate = UI.formatDateShort(msg.createdAt || new Date());
    if (msgDate !== this.lastDate) {
      this.lastDate = msgDate;
      const divider = document.createElement('div');
      divider.className   = 'chat-date-divider';
      divider.textContent = msgDate;
      container.appendChild(divider);
    }

    const isOwn    = STATE.user && msg.userId === STATE.user.id;
    const isSystem = msg.type === 'system';
    const initials = UI.getInitials(msg.userName || 'А');
    const time     = UI.formatTime(msg.createdAt || new Date());

    const el = document.createElement('div');

    if (isSystem) {
      el.className = 'chat-message chat-message--system';
      el.innerHTML = `<span class="chat-message__system-text">${UI.escapeHtml(msg.text)}</span>`;
    } else {
      el.className = `chat-message ${isOwn ? 'chat-message--own' : ''}`;
      el.innerHTML = `
        ${!isOwn ? `<div class="chat-message__avatar">${initials}</div>` : ''}
        <div class="chat-message__bubble">
          ${!isOwn ? `<div class="chat-message__author">${UI.escapeHtml(msg.userName || 'Житель')}</div>` : ''}
          <div class="chat-message__text">${UI.escapeHtml(msg.text)}</div>
          <div class="chat-message__time">${time}</div>
        </div>
        ${isOwn ? `<div class="chat-message__avatar">${initials}</div>` : ''}`;
    }

    container.appendChild(el);

    if (scroll) this.scrollToBottom();
  },

  /* Прокрутить чат вниз */
  scrollToBottom() {
    const container = document.getElementById('chatMessages');
    if (container) {
      container.scrollTop = container.scrollHeight;
    }
  },

  /* Рендер списка онлайн пользователей */
  renderOnlineUsers(users) {
    const list    = document.getElementById('onlineUsersList');
    const countEl = document.getElementById('onlineCount');
    if (!list) return;

    if (countEl) countEl.textContent = users.length;

    if (users.length === 0) {
      list.innerHTML = `<li class="online-list__empty">Никого нет онлайн</li>`;
      return;
    }

    list.innerHTML = users.map(u => `
      <li class="online-list__item">
        <span class="online-list__dot"></span>
        <div>
          <div class="online-list__name">${UI.escapeHtml(u.name || 'Житель')}</div>
          ${u.apartment
            ? `<div class="online-list__apt">кв. ${UI.escapeHtml(u.apartment)}</div>`
            : ''}
        </div>
      </li>`
    ).join('');
  },

  /* Показать индикатор печати */
  showTyping(userId, userName) {
    STATE.chat.typingUsers.set(userId, userName);
    this.updateTypingIndicator();
  },

  /* Скрыть индикатор печати */
  hideTyping(userId) {
    STATE.chat.typingUsers.delete(userId);
    this.updateTypingIndicator();
  },

  /* Обновить текст индикатора печати */
  updateTypingIndicator() {
    const el = document.getElementById('typingIndicator');
    if (!el) return;

    const users = [...STATE.chat.typingUsers.values()].filter(name => {
      // Не показываем себя
      return name !== STATE.user?.name;
    });

    if (users.length === 0) {
      el.innerHTML = '';
      return;
    }

    const names = users.slice(0, 3).map(n => `<strong>${UI.escapeHtml(n)}</strong>`).join(', ');
    const verb  = users.length === 1 ? 'печатает' : 'печатают';
    el.innerHTML = `
      <div class="typing-dots">
        <span></span><span></span><span></span>
      </div>
      ${names} ${verb}...`;
  },

  /* Сбросить счётчик непрочитанных */
  resetUnread() {
    STATE.chat.unreadCount = 0;
    Navbar.updateChatBadge(0);
  },
};

/* ═══════════════════════════════════════════════════════════
   ПРОФИЛЬ
   ═══════════════════════════════════════════════════════════ */
const Profile = {
  initialized: false,

  async load() {
    if (!STATE.user) return;

    this.renderHeader();

    if (!this.initialized) {
      this.bindEvents();
      this.initialized = true;
    }

    await this.loadStats();
    await this.loadMyAnnouncements();
    await this.loadMyServices();
  },

  /* Шапка профиля */
  renderHeader() {
    const u = STATE.user;
    const initials = UI.getInitials(u.name || 'А');

    const avatarEl = document.getElementById('profileAvatar');
    const nameEl   = document.getElementById('profileName');
    const emailEl  = document.getElementById('profileEmail');
    const metaEl   = document.getElementById('profileMeta');

    if (avatarEl) avatarEl.textContent = initials;
    if (nameEl)   nameEl.textContent   = u.name;
    if (emailEl)  emailEl.textContent  = u.email;
    if (metaEl) {
      const parts = [];
      if (u.apartment) parts.push(`🏠 кв. ${u.apartment}`);
      if (u.phone)     parts.push(`📞 ${u.phone}`);
      const joined = u.createdAt
        ? `📅 С нами с ${UI.formatDate(u.createdAt)}`
        : '';
      if (joined) parts.push(joined);
      metaEl.textContent = parts.join(' · ');
    }
  },

  /* Статистика */
  async loadStats() {
    const res = await API.get('/profile/stats');
    if (!res.success) return;

    const { announcements, services, messages } = res.stats;
    const annEl = document.getElementById('profileStatAnn');
    const srvEl = document.getElementById('profileStatSrv');
    const msgEl = document.getElementById('profileStatMsg');

    if (annEl) annEl.textContent = announcements;
    if (srvEl) srvEl.textContent = services;
    if (msgEl) msgEl.textContent = messages;
  },

  /* Мои объявления */
  async loadMyAnnouncements() {
    const listEl = document.getElementById('myAnnouncementsList');
    if (!listEl) return;

    listEl.innerHTML = `<div class="loading-state"><div class="spinner"></div></div>`;

    const res = await API.get('/announcements?my=true&limit=50');
    if (!res.success) {
      listEl.innerHTML = `<p style="color:var(--color-gray-400);font-size:var(--font-size-sm)">Ошибка загрузки.</p>`;
      return;
    }

    const items = res.announcements || [];
    if (items.length === 0) {
      listEl.innerHTML = `
        <div class="empty-state" style="padding:var(--space-8)">
          <div class="empty-state__icon">📋</div>
          <p class="empty-state__title">Нет объявлений</p>
          <p class="empty-state__text">Вы ещё не создавали объявлений.</p>
        </div>`;
      return;
    }

    listEl.innerHTML = items.map(a => `
      <div class="my-item">
        <div class="my-item__content">
          <div class="my-item__title">${UI.escapeHtml(a.title)}</div>
          <div class="my-item__meta">
            <span>${UI.getCategoryLabel('ann', a.category)}</span>
            <span>${UI.formatDate(a.createdAt)}</span>
          </div>
        </div>
        <div class="my-item__actions">
          <button class="btn btn--outline btn--sm" data-edit-ann="${a._id}">✏️</button>
          <button class="btn btn--danger btn--sm"  data-del-ann="${a._id}">🗑</button>
        </div>
      </div>`
    ).join('');

    listEl.querySelectorAll('[data-edit-ann]').forEach(btn => {
      btn.addEventListener('click', () => {
        Router.go('announcements');
        setTimeout(() => Announcements.openModal(btn.dataset.editAnn), 300);
      });
    });

    listEl.querySelectorAll('[data-del-ann]').forEach(btn => {
      btn.addEventListener('click', () => {
        Announcements.confirmDelete(btn.dataset.delAnn);
      });
    });
  },

  /* Мои услуги */
  async loadMyServices() {
    const listEl = document.getElementById('myServicesList');
    if (!listEl) return;

    listEl.innerHTML = `<div class="loading-state"><div class="spinner"></div></div>`;

    const res = await API.get('/services?my=true&limit=50');
    if (!res.success) {
      listEl.innerHTML = `<p style="color:var(--color-gray-400);font-size:var(--font-size-sm)">Ошибка загрузки.</p>`;
      return;
    }

    const items = res.services || [];
    if (items.length === 0) {
      listEl.innerHTML = `
        <div class="empty-state" style="padding:var(--space-8)">
          <div class="empty-state__icon">🛠</div>
          <p class="empty-state__title">Нет услуг</p>
          <p class="empty-state__text">Вы ещё не предлагали услуги.</p>
        </div>`;
      return;
    }

    listEl.innerHTML = items.map(s => `
      <div class="my-item">
        <div class="my-item__content">
          <div class="my-item__title">${UI.escapeHtml(s.title)}</div>
          <div class="my-item__meta">
            <span>${UI.getCategoryLabel('srv', s.category)}</span>
            ${s.price ? `<span>💰 ${UI.escapeHtml(s.price)}</span>` : ''}
            <span>${UI.formatDate(s.createdAt)}</span>
          </div>
        </div>
        <div class="my-item__actions">
          <button class="btn btn--outline btn--sm" data-edit-srv="${s._id}">✏️</button>
          <button class="btn btn--danger btn--sm"  data-del-srv="${s._id}">🗑</button>
        </div>
      </div>`
    ).join('');

    listEl.querySelectorAll('[data-edit-srv]').forEach(btn => {
      btn.addEventListener('click', () => {
        Router.go('services');
        setTimeout(() => Services.openModal(btn.dataset.editSrv), 300);
      });
    });

    listEl.querySelectorAll('[data-del-srv]').forEach(btn => {
      btn.addEventListener('click', () => {
        Services.confirmDelete(btn.dataset.delSrv);
      });
    });
  },

  /* Навесить события */
  bindEvents() {
    // Вкладки профиля
    document.querySelectorAll('[data-profile-tab]').forEach(tab => {
      tab.addEventListener('click', () => {
        document.querySelectorAll('[data-profile-tab]').forEach(t => t.classList.remove('tab--active'));
        document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('tab-content--active'));
        tab.classList.add('tab--active');
        const content = document.getElementById(`tab-${tab.dataset.profileTab}`);
        if (content) content.classList.add('tab-content--active');
      });
    });

    // Форма редактирования профиля
    document.getElementById('profileEditForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      await this.saveProfile();
    });

    // Смена пароля
    document.getElementById('changePasswordForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      await this.changePassword();
    });

    // Удаление аккаунта
    document.getElementById('deleteAccountBtn')?.addEventListener('click', () => {
      this.confirmDeleteAccount();
    });
  },

  /* Сохранить профиль */
  async saveProfile() {
    const name      = document.getElementById('editName')?.value.trim();
    const apartment = document.getElementById('editApartment')?.value.trim();
    const phone     = document.getElementById('editPhone')?.value.trim();

    if (!name || name.length < 2) {
      Toast.show('warning', 'Проверьте данные', 'Имя должно содержать минимум 2 символа.');
      return;
    }

    UI.setLoading('profileSaveBtn', true, 'Сохраняем...');

    const res = await API.put('/profile', { name, apartment, phone });

    UI.setLoading('profileSaveBtn', false, '💾 Сохранить');

    if (res.success) {
      STATE.user = { ...STATE.user, name, apartment, phone };
      localStorage.setItem('user', JSON.stringify(STATE.user));
      Navbar.updateVisibility();
      this.renderHeader();
      Toast.show('success', 'Сохранено!', 'Профиль обновлён.');
    } else {
      Toast.show('error', 'Ошибка', res.error || 'Не удалось сохранить профиль.');
    }
  },

  /* Сменить пароль */
  async changePassword() {
    const currentPassword = document.getElementById('currentPassword')?.value;
    const newPassword     = document.getElementById('newPassword')?.value;
    const confirmPassword = document.getElementById('confirmNewPassword')?.value;

    if (!currentPassword) {
      Toast.show('warning', 'Внимание', 'Введите текущий пароль.');
      return;
    }
    if (!newPassword || newPassword.length < 6) {
      Toast.show('warning', 'Внимание', 'Новый пароль должен содержать минимум 6 символов.');
      return;
    }
    if (newPassword !== confirmPassword) {
      Toast.show('warning', 'Внимание', 'Пароли не совпадают.');
      return;
    }

    UI.setLoading('changePasswordBtn', true, 'Меняем...');

    const res = await API.put('/profile/password', { currentPassword, newPassword });

    UI.setLoading('changePasswordBtn', false, '🔒 Сменить пароль');

    if (res.success) {
      document.getElementById('changePasswordForm')?.reset();
      Toast.show('success', 'Готово!', 'Пароль успешно изменён.');
    } else {
      Toast.show('error', 'Ошибка', res.error || 'Не удалось сменить пароль.');
    }
  },

  /* Подтверждение удаления аккаунта */
  confirmDeleteAccount() {
    Modal.confirm(
      '⚠️ Удалить аккаунт',
      'Вы уверены? Все ваши данные, объявления и услуги будут удалены безвозвратно.',
      async () => {
        const res = await API.delete('/profile');
        if (res.success) {
          Toast.show('info', 'Аккаунт удалён', 'Ваш аккаунт был удалён.');
          Auth.logout(false);
        } else {
          Toast.show('error', 'Ошибка', res.error || 'Не удалось удалить аккаунт.');
        }
      }
    );
  },
};

/* ═══════════════════════════════════════════════════════════
   МОДАЛЬНЫЕ ОКНА
   ═══════════════════════════════════════════════════════════ */
const Modal = {
  overlay:     null,
  activeModal: null,
  confirmCb:   null,

  init() {
    this.overlay = document.getElementById('modalOverlay');

    // Закрытие по оверлею
    this.overlay?.addEventListener('click', () => {
      if (this.activeModal) this.close(this.activeModal);
    });

    // Закрытие по Escape
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.activeModal) {
        this.close(this.activeModal);
      }
    });

    // Кнопки data-close-modal
    document.querySelectorAll('[data-close-modal]').forEach(btn => {
      btn.addEventListener('click', () => this.close(btn.dataset.closeModal));
    });

    // Кнопка подтверждения
    document.getElementById('confirmActionBtn')?.addEventListener('click', async () => {
      if (this.confirmCb) {
        UI.setLoading('confirmActionBtn', true, 'Выполняем...');
        await this.confirmCb();
        UI.setLoading('confirmActionBtn', false, 'Удалить');
        this.close('modalConfirm');
        this.confirmCb = null;
      }
    });
  },

  /* Открыть модалку */
  open(id) {
    const modal = document.getElementById(id);
    if (!modal) return;

    // Закрываем предыдущую если есть
    if (this.activeModal && this.activeModal !== id) {
      this.close(this.activeModal);
    }

    this.overlay?.classList.add('modal-overlay--visible');
    modal.classList.add('modal--visible');
    modal.style.display = 'flex';
    this.activeModal = id;

    // Фокус на первый input
    setTimeout(() => {
      const firstInput = modal.querySelector('input:not([type="hidden"]), textarea');
      if (firstInput) firstInput.focus();
    }, 50);

    // Блокируем скролл страницы
    document.body.style.overflow = 'hidden';
  },

  /* Закрыть модалку */
  close(id) {
    const modal = document.getElementById(id);
    if (!modal) return;

    modal.classList.remove('modal--visible');
    modal.style.display = 'none';

    if (this.activeModal === id) {
      this.activeModal = null;
      this.overlay?.classList.remove('modal-overlay--visible');
      document.body.style.overflow = '';
    }
  },

  /* Модалка подтверждения */
  confirm(title, text, callback) {
    const titleEl = document.getElementById('confirmTitle');
    const textEl  = document.getElementById('confirmText');
    const alertEl = document.getElementById('confirmAlert');

    if (titleEl) titleEl.textContent = title;
    if (textEl)  textEl.textContent  = text;
    if (alertEl) alertEl.style.display = 'none';

    this.confirmCb = callback;
    this.open('modalConfirm');
  },
};

/* ═══════════════════════════════════════════════════════════
   TOAST УВЕДОМЛЕНИЯ
   ═══════════════════════════════════════════════════════════ */
const Toast = {
  icons: {
    success: '✅',
    error:   '❌',
    warning: '⚠️',
    info:    'ℹ️',
  },

  titles: {
    success: 'Успешно',
    error:   'Ошибка',
    warning: 'Внимание',
    info:    'Информация',
  },

  show(type, title, text = '', duration = CONFIG.TOAST_DURATION) {
    const container = document.getElementById('toastContainer');
    if (!container) return;

    const icon  = this.icons[type]  || 'ℹ️';
    const toast = document.createElement('div');
    toast.className = `toast toast--${type}`;
    toast.innerHTML = `
      <span class="toast__icon">${icon}</span>
      <div class="toast__body">
        <div class="toast__title">${UI.escapeHtml(title)}</div>
        ${text ? `<div class="toast__text">${UI.escapeHtml(text)}</div>` : ''}
      </div>
      <button class="toast__close" aria-label="Закрыть">✕</button>`;

    container.appendChild(toast);

    // Закрытие вручную
    toast.querySelector('.toast__close')?.addEventListener('click', () => {
      this.dismiss(toast);
    });

    // Авто-скрытие
    const timer = setTimeout(() => this.dismiss(toast), duration);

    // Пауза при наведении
    toast.addEventListener('mouseenter', () => clearTimeout(timer));
    toast.addEventListener('mouseleave', () => {
      setTimeout(() => this.dismiss(toast), 1500);
    });
  },

  dismiss(toast) {
    if (!toast.parentNode) return;
    toast.classList.add('toast--out');
    setTimeout(() => toast.remove(), 300);
  },
};

/* ═══════════════════════════════════════════════════════════
   ВАЛИДАЦИЯ
   ═══════════════════════════════════════════════════════════ */
const Validate = {
  email(value) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
  },

  showError(id, message) {
    const el = document.getElementById(id);
    if (el) el.textContent = message;
    // Подсвечиваем поле
    const field = el?.previousElementSibling?.querySelector?.('.form-input')
                  || el?.previousElementSibling;
    if (field?.classList?.contains('form-input')) {
      field.classList.add('form-input--error');
    }
  },

  clearError(id) {
    const el = document.getElementById(id);
    if (el) el.textContent = '';
    const field = el?.previousElementSibling?.querySelector?.('.form-input')
                  || el?.previousElementSibling;
    if (field?.classList?.contains('form-input')) {
      field.classList.remove('form-input--error');
    }
  },

  /* Индикатор надёжности пароля */
  checkPasswordStrength(password) {
    const fillEl  = document.getElementById('passwordStrengthFill');
    const labelEl = document.getElementById('passwordStrengthLabel');
    if (!fillEl || !labelEl) return;

    let score = 0;
    if (password.length >= 6)  score++;
    if (password.length >= 10) score++;
    if (/[A-Z]/.test(password)) score++;
        if (/[0-9]/.test(password))                    score++;
    if (/[^A-Za-z0-9]/.test(password))             score++;

    const levels = [
      { label: '',          color: 'transparent', width: '0%'   },
      { label: 'Очень слабый', color: '#ef4444',  width: '20%'  },
      { label: 'Слабый',       color: '#f97316',  width: '40%'  },
      { label: 'Средний',      color: '#eab308',  width: '60%'  },
      { label: 'Хороший',      color: '#22c55e',  width: '80%'  },
      { label: 'Отличный',     color: '#16a34a',  width: '100%' },
    ];

    const level = levels[Math.min(score, 5)];
    fillEl.style.width            = level.width;
    fillEl.style.backgroundColor  = level.color;
    labelEl.textContent           = level.label;
    labelEl.style.color           = level.color;
  },
};

/* ═══════════════════════════════════════════════════════════
   UI — вспомогательные функции интерфейса
   ═══════════════════════════════════════════════════════════ */
const UI = {
  /* Установить состояние загрузки кнопки */
  setLoading(id, loading, text = '') {
    const btn = document.getElementById(id);
    if (!btn) return;
    btn.disabled = loading;
    if (text) btn.textContent = loading ? `⏳ ${text}` : text;
  },

  /* Получить инициалы из имени */
  getInitials(name = '') {
    return name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map(w => w[0]?.toUpperCase() || '')
      .join('') || '?';
  },

  /* Экранирование HTML */
  escapeHtml(str = '') {
    return String(str)
      .replace(/&/g,  '&amp;')
      .replace(/</g,  '&lt;')
      .replace(/>/g,  '&gt;')
      .replace(/"/g,  '&quot;')
      .replace(/'/g,  '&#039;');
  },

  /* Форматирование даты (полная: «12 янв. 2025») */
  formatDate(dateStr) {
    if (!dateStr) return '';
    try {
      return new Date(dateStr).toLocaleDateString('ru-RU', {
        day:   'numeric',
        month: 'short',
        year:  'numeric',
      });
    } catch { return ''; }
  },

  /* Форматирование даты (короткая: «12 января» или «Сегодня») */
  formatDateShort(dateStr) {
    if (!dateStr) return '';
    try {
      const date  = new Date(dateStr);
      const today = new Date();
      const yesterday = new Date(today);
      yesterday.setDate(today.getDate() - 1);

      if (date.toDateString() === today.toDateString())     return 'Сегодня';
      if (date.toDateString() === yesterday.toDateString()) return 'Вчера';

      return date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
    } catch { return ''; }
  },

  /* Форматирование времени: «14:35» */
  formatTime(dateStr) {
    if (!dateStr) return '';
    try {
      return new Date(dateStr).toLocaleTimeString('ru-RU', {
        hour:   '2-digit',
        minute: '2-digit',
      });
    } catch { return ''; }
  },

  /* Лейблы категорий объявлений */
  annCategories: {
    general:  '📢 Общее',
    lost:     '🔍 Потеряно/Найдено',
    sell:     '🛒 Продажа',
    event:    '🎉 Мероприятие',
    help:     '🤝 Помощь',
    other:    '📌 Прочее',
  },

  /* Лейблы категорий услуг */
  srvCategories: {
    repair:   '🔧 Ремонт',
    cleaning: '🧹 Уборка',
    tutoring: '📚 Репетиторство',
    delivery: '🚚 Доставка',
    beauty:   '💄 Красота',
    it:       '💻 IT-помощь',
    other:    '📌 Прочее',
  },

  getCategoryLabel(type, key) {
    if (type === 'ann') return this.annCategories[key] || key;
    if (type === 'srv') return this.srvCategories[key] || key;
    return key;
  },
};

/* ═══════════════════════════════════════════════════════════
   ИНИЦИАЛИЗАЦИЯ ПРИЛОЖЕНИЯ
   ═══════════════════════════════════════════════════════════ */
document.addEventListener('DOMContentLoaded', () => {
  // Инициализируем модули
  Modal.init();
  Navbar.init();
  Auth.init();

  // Профиль — заполняем поля редактирования при открытии
  document.querySelector('[data-page="profile"]')?.addEventListener('click', () => {
    if (STATE.user) {
      const u = STATE.user;
      const nameEl = document.getElementById('editName');
      const aptEl  = document.getElementById('editApartment');
      const telEl  = document.getElementById('editPhone');
      if (nameEl) nameEl.value = u.name      || '';
      if (aptEl)  aptEl.value  = u.apartment || '';
      if (telEl)  telEl.value  = u.phone     || '';
    }
  });

  // Стартовая страница
  Router.go(STATE.token ? 'home' : 'home');

  // Если уже авторизован — загружаем статистику
  if (STATE.token) {
    Home.load();
  }
});