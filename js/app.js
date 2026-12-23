(() => {
  'use strict';

  /* ==========================================================================
     UÑAS PATY — AGENDA EN LÍNEA COMPARTIDA
     Página pública de reservas + panel privado para la administradora.
     Datos y seguridad: Supabase (PostgreSQL + RLS + funciones seguras).
     ========================================================================== */

  const APPT_STATUSES = ['Confirmada', 'Pendiente', 'Completada', 'Cancelada'];
  const ACTIVE_STATUSES = ['Confirmada', 'Pendiente'];
  const DEFAULT_TZ = 'America/Bogota';
  const DEFAULT_STUDIO_NAME = 'Uñas Paty';

  const DAY_NAMES = [
    { idx: 1, label: 'Lun', full: 'Lunes' },
    { idx: 2, label: 'Mar', full: 'Martes' },
    { idx: 3, label: 'Mié', full: 'Miércoles' },
    { idx: 4, label: 'Jue', full: 'Jueves' },
    { idx: 5, label: 'Vie', full: 'Viernes' },
    { idx: 6, label: 'Sáb', full: 'Sábado' },
    { idx: 0, label: 'Dom', full: 'Domingo' }
  ];

  // Iconos SVG pequeños para las tarjetas de citas (se ven nítidos en cualquier pantalla)
  const META_ICONS = {
    date: '<svg class="meta-ico" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>',
    time: '<svg class="meta-ico" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>',
    service: '<svg class="meta-ico" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>',
    phone: '<svg class="meta-ico" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg>',
    notes: '<svg class="meta-ico" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>'
  };

  // Estado global de la aplicación
  const state = {
    ready: false,
    mode: 'public',            // 'public' | 'login' | 'admin'
    adminTab: 'citas',         // 'agendar' | 'citas' | 'servicios'

    // Datos del estudio (públicos)
    settings: null,
    services: [],

    // Flujo de reserva
    selectedServiceId: '',
    selectedDate: '',
    selectedTime: '',
    viewYear: 0,
    viewMonth: 0,
    slotFilter: 'all',         // 'all' | 'available'

    // Disponibilidad: 'YYYY-MM-DD' -> [{ start, end }] en minutos
    busyByDate: {},
    busyLoadedMonths: new Set(),
    busyLoadFailed: new Set(),
    busyMonthTokens: {},
    calLoading: false,

    // Sesión y panel de administración
    session: null,
    isAdmin: false,
    adminEmail: '',
    ignoreHashOnce: false,
    appointments: [],
    apptScope: 'upcoming',     // 'upcoming' | 'today' | 'all'
    apptSearch: '',
    apptStatusFilter: 'Todas',
    apptLoadedAt: null,
    apptLoadError: false,
    apptRefreshing: false,

    // Interfaz
    lastCreatedAppt: null,
    confirmCallback: null,
    activeModal: null,
    focusBeforeModal: null,
    draftWorkingDays: [],
    editingApptId: null,
    editTimeReqId: 0,
    lastKnownToday: '',
    bookingSubmitting: false,
    loginSubmitting: false
  };

  let sb = null;

  function $(id) {
    return document.getElementById(id);
  }

  /* ==========================================================================
     UTILIDADES DE FECHA, HORA Y FORMATO
     ========================================================================== */

  function pad(n) {
    return String(n).padStart(2, '0');
  }

  function toDateStr(d) {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function parseDateStr(str) {
    const [y, m, d] = String(str).split('-').map(Number);
    return new Date(y, m - 1, d);
  }

  function addDays(dateStr, days) {
    const d = parseDateStr(dateStr);
    d.setDate(d.getDate() + days);
    return toDateStr(d);
  }

  function isValidDateStr(str) {
    if (typeof str !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(str)) return false;
    const d = parseDateStr(str);
    return !Number.isNaN(d.getTime()) && toDateStr(d) === str;
  }

  function isValidTimeStr(str) {
    return typeof str === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(str);
  }

  function timeToMin(hhmm) {
    const [h, m] = String(hhmm).slice(0, 5).split(':').map(Number);
    return h * 60 + m;
  }

  function minToTime(totalMin) {
    const h = Math.floor(totalMin / 60);
    const m = totalMin % 60;
    return `${pad(h)}:${pad(m)}`;
  }

  function formatTime12h(hhmm) {
    const [h, m] = String(hhmm).slice(0, 5).split(':').map(Number);
    const ampm = h >= 12 ? 'p.m.' : 'a.m.';
    const h12 = h % 12 || 12;
    return `${h12}:${pad(m)} ${ampm}`;
  }

  function formatCOP(amount) {
    return '$' + Math.round(Number(amount) || 0).toLocaleString('es-CO');
  }

  function formatLongDate(dateStr) {
    const d = parseDateStr(dateStr);
    const s = d.toLocaleDateString('es-CO', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric'
    });
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  function normalizeText(str) {
    return String(str ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function monthKey(year, month) {
    return `${year}-${pad(month + 1)}`;
  }

  function monthRange(year, month) {
    const from = `${year}-${pad(month + 1)}-01`;
    const last = new Date(year, month + 1, 0).getDate();
    const to = `${year}-${pad(month + 1)}-${pad(last)}`;
    return { from, to };
  }

  /**
   * Fecha y hora actuales en la zona horaria del estudio (Colombia por defecto).
   * Así la disponibilidad coincide con la validación del servidor aunque la
   * clienta esté en otra zona horaria.
   */
  function getStudioNow() {
    const tz = (window.APP_CONFIG && window.APP_CONFIG.TIMEZONE) || DEFAULT_TZ;
    try {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: tz,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23'
      }).formatToParts(new Date());
      const map = {};
      for (const p of parts) {
        if (p.type !== 'literal') map[p.type] = p.value;
      }
      let hh = Number(map.hour);
      if (hh === 24) hh = 0;
      return {
        date: `${map.year}-${map.month}-${map.day}`,
        minutes: hh * 60 + Number(map.minute)
      };
    } catch (err) {
      const d = new Date();
      return { date: toDateStr(d), minutes: d.getHours() * 60 + d.getMinutes() };
    }
  }

  function getTodayStr() {
    return getStudioNow().date;
  }

  function getNextWorkingDate(startStr) {
    if (!state.settings) return startStr;
    let d = startStr;
    for (let i = 0; i < 60; i++) {
      if (state.settings.workingDays.includes(parseDateStr(d).getDay())) return d;
      d = addDays(d, 1);
    }
    return startStr;
  }

  /* ==========================================================================
     DISPONIBILIDAD (misma lógica que la función create_booking en Supabase)
     ========================================================================== */

  function getSelectedService() {
    return state.services.find(s => s.id === state.selectedServiceId) || state.services[0] || null;
  }

  function getBusyForDate(dateStr) {
    return state.busyByDate[dateStr] || [];
  }

  /**
   * Evalúa todas las franjas de un día para una duración dada.
   * Devuelve: { time, endTime, status: 'available'|'busy'|'insufficient'|'past', label, title }
   */
  function evaluateDaySlots(dateStr, durationMin, busyList, opts = {}) {
    const s = opts.settings || state.settings;
    if (!s || !isValidDateStr(dateStr)) return [];
    const now = opts.now || getStudioNow();
    const todayStr = now.date;
    const dayOfWeek = parseDateStr(dateStr).getDay();

    if (!s.workingDays.includes(dayOfWeek) || dateStr < todayStr) {
      return [];
    }

    const openMin = timeToMin(s.openTime);
    const closeMin = timeToMin(s.closeTime);
    const step = Number(s.slotStep) || 30;
    const lunchEnabled = Boolean(s.lunchEnabled);
    const lunchS = lunchEnabled ? timeToMin(s.lunchStart) : -1;
    const lunchE = lunchEnabled ? timeToMin(s.lunchEnd) : -1;
    const nowMin = now.minutes;
    const busy = (busyList || []).filter(b => b && Number.isFinite(b.start) && Number.isFinite(b.end));

    const slots = [];
    for (let t = openMin; t < closeMin; t += step) {
      // Omitir franjas que inician dentro del almuerzo
      if (lunchEnabled && t >= lunchS && t < lunchE) {
        continue;
      }

      const end = t + durationMin;
      const timeStr = minToTime(t);
      const endStr = minToTime(end);

      // 1. Hora ya pasada (si es hoy)
      if (dateStr === todayStr && t <= nowMin + 5) {
        slots.push({ time: timeStr, endTime: endStr, status: 'past', label: 'Pasada', title: 'Esta hora ya pasó' });
        continue;
      }

      // 2. El inicio cae dentro de una cita existente
      if (busy.some(b => t >= b.start && t < b.end)) {
        slots.push({ time: timeStr, endTime: endStr, status: 'busy', label: 'Ocupado', title: 'La hora de inicio cae dentro de otra cita' });
        continue;
      }

      // 3. El bloque completo excede el cierre, cruza el almuerzo o se solapa con otra cita
      const exceedsClose = end > closeMin;
      const overlapsLunch = lunchEnabled && t < lunchE && end > lunchS;
      const overlapsBusy = busy.some(b => t < b.end && end > b.start);

      if (exceedsClose || overlapsLunch || overlapsBusy) {
        const reason = exceedsClose ? 'No alcanza' : overlapsLunch ? 'Almuerzo' : 'Se cruza';
        const title = exceedsClose
          ? 'El servicio terminaría después de la hora de cierre'
          : overlapsLunch
            ? 'El servicio se cruza con la pausa de almuerzo'
            : 'El servicio se cruza con otra cita';
        slots.push({ time: timeStr, endTime: endStr, status: 'insufficient', label: reason, title });
        continue;
      }

      slots.push({
        time: timeStr,
        endTime: endStr,
        status: 'available',
        label: 'Disponible',
        title: `Disponible de ${formatTime12h(timeStr)} a ${formatTime12h(endStr)}`
      });
    }

    return slots;
  }

  /* ==========================================================================
     MAPEO DE DATOS DE SUPABASE (snake_case -> camelCase)
     ========================================================================== */

  function mapSettings(row) {
    const workingDays = Array.isArray(row.working_days)
      ? [...new Set(row.working_days.map(Number).filter(d => Number.isInteger(d) && d >= 0 && d <= 6))]
      : [1, 2, 3, 4, 5, 6];
    return {
      studioName: (row.studio_name || DEFAULT_STUDIO_NAME).trim() || DEFAULT_STUDIO_NAME,
      openTime: String(row.open_time || '09:00').slice(0, 5),
      closeTime: String(row.close_time || '19:00').slice(0, 5),
      slotStep: Number(row.slot_step) === 60 ? 60 : 30,
      lunchEnabled: Boolean(row.lunch_enabled),
      lunchStart: String(row.lunch_start || '13:00').slice(0, 5),
      lunchEnd: String(row.lunch_end || '14:00').slice(0, 5),
      workingDays: workingDays.length ? workingDays : [1, 2, 3, 4, 5, 6]
    };
  }

  function mapService(row) {
    return {
      id: row.id,
      name: String(row.name || '').trim(),
      duration: Number(row.duration) || 60,
      price: Number(row.price) || 0,
      sortOrder: Number(row.sort_order) || 0
    };
  }

  function mapAppointment(row) {
    return {
      id: row.id,
      code: row.booking_code || '',
      date: String(row.appt_date || row.date || '').slice(0, 10),
      time: String(row.appt_time || row.time || '').slice(0, 5),
      duration: Number(row.duration) || 60,
      serviceId: row.service_id || '',
      serviceName: row.service_name || 'Servicio',
      price: Number(row.price) || 0,
      clientName: row.client_name || '',
      clientPhone: row.client_phone || '',
      notes: row.notes || '',
      status: APPT_STATUSES.includes(row.status) ? row.status : 'Pendiente',
      createdAt: row.created_at || ''
    };
  }

  /* ==========================================================================
     MENSAJES DE ERROR AMIGABLES
     ========================================================================== */

  function friendlyError(err, fallback = 'Ocurrió un error inesperado. Intenta de nuevo.') {
    if (!err) return fallback;
    const raw = String(err.message || err.error_description || err.msg || err.error || '').trim();
    const code = String(err.code || err.status || '');
    if (!raw && !code) return fallback;

    if (/failed to fetch|networkerror|load failed|fetch failed|network request failed|err_name_not_resolved/i.test(raw)) {
      return 'No se pudo conectar con el servidor. Revisa tu conexión a internet e intenta de nuevo.';
    }
    if (/invalid login credentials/i.test(raw)) return 'Correo o contraseña incorrectos.';
    if (/email not confirmed/i.test(raw)) return 'El correo de la administradora aún no está confirmado en Supabase.';
    if (/rate limit|too many requests|over_email_send_rate_limit/i.test(raw) || code === '429') {
      return 'Demasiados intentos. Espera un momento y vuelve a intentar.';
    }
    if (/user already registered/i.test(raw)) return 'Ese correo ya está registrado.';
    if (code === '42P01' || /relation .* does not exist|no está configurada/i.test(raw)) {
      return 'La base de datos aún no está configurada. Ejecuta supabase/setup.sql en el SQL Editor de Supabase.';
    }
    if (code === 'PGRST116') {
      return 'No tienes permiso para realizar esta acción o el registro ya no existe.';
    }
    if (code === '42501' || /permission denied|row-level security|not authorized/i.test(raw)) {
      return 'Tu cuenta no tiene permiso para realizar esta acción.';
    }
    if (/jwt expired|invalid jwt/i.test(raw)) {
      return 'Tu sesión expiró. Vuelve a iniciar sesión.';
    }
    return raw || fallback;
  }

  /* ==========================================================================
     CONFIGURACIÓN, DISPONIBILIDAD Y CARGA DE DATOS
     ========================================================================== */

  function isConfigured() {
    const c = window.APP_CONFIG || {};
    const url = String(c.SUPABASE_URL || '').trim();
    const key = String(c.SUPABASE_ANON_KEY || '').trim();
    return /^https?:\/\//i.test(url) &&
      !/TU-PROYECTO/i.test(url) &&
      key.length >= 20 &&
      !/TU_ANON_KEY/i.test(key);
  }

  function showOnlyScreen(id) {
    ['loadingScreen', 'setupScreen', 'errorScreen', 'appShell'].forEach(sid => {
      const el = $(sid);
      if (el) el.hidden = (sid !== id);
    });
  }

  function showErrorScreen(title, message) {
    $('errorTitle').textContent = title || 'No se pudo cargar la agenda';
    $('errorMessage').textContent = message || 'Intenta de nuevo en unos segundos.';
    showOnlyScreen('errorScreen');
  }

  function renderStudioBranding() {
    const name = (state.settings && state.settings.studioName) || DEFAULT_STUDIO_NAME;
    $('headerStudioName').textContent = name;
    $('footerStudioName').textContent = name;
    document.title = (state.mode === 'admin' || state.mode === 'login')
      ? `Administración — ${name}`
      : `${name} — Reserva tu cita en línea`;
  }

  function ensureSelectedDateValid() {
    if (!state.settings) return;
    const today = getTodayStr();
    const d = isValidDateStr(state.selectedDate) ? state.selectedDate : '';
    const valid = Boolean(d) && d >= today && state.settings.workingDays.includes(parseDateStr(d).getDay());
    if (valid) return;

    state.selectedDate = state.settings.workingDays.includes(parseDateStr(today).getDay())
      ? today
      : getNextWorkingDate(today);
    state.selectedTime = '';
    const pd = parseDateStr(state.selectedDate);
    state.viewYear = pd.getFullYear();
    state.viewMonth = pd.getMonth();
  }

  async function loadCoreData() {
    const [settingsRes, servicesRes] = await Promise.all([
      sb.from('settings').select('*').eq('id', 1).maybeSingle(),
      sb.from('services').select('*').order('sort_order', { ascending: true }).order('created_at', { ascending: true })
    ]);
    if (settingsRes.error) throw settingsRes.error;
    if (servicesRes.error) throw servicesRes.error;
    if (!settingsRes.data) {
      throw new Error('La base de datos aún no está configurada. Ejecuta supabase/setup.sql en el SQL Editor de Supabase.');
    }

    state.settings = mapSettings(settingsRes.data);
    state.services = (servicesRes.data || []).map(mapService).sort((a, b) => a.sortOrder - b.sortOrder);

    if (!state.services.some(s => s.id === state.selectedServiceId)) {
      state.selectedServiceId = (state.services[1] || state.services[0])?.id || '';
    }

    ensureSelectedDateValid();
    renderStudioBranding();
  }

  /* --------------------------------------------------------------------------
     Caché de disponibilidad (rangos ocupados por mes, sin datos personales)
     -------------------------------------------------------------------------- */

  async function fetchBusyMonth(year, month, opts = {}) {
    const { force = false } = opts;
    const key = monthKey(year, month);
    if (!force && state.busyLoadedMonths.has(key)) return true;

    const token = (state.busyMonthTokens[key] || 0) + 1;
    state.busyMonthTokens[key] = token;

    const { from, to } = monthRange(year, month);
    let data, error;
    try {
      const res = await sb.rpc('get_public_busy', { p_from: from, p_to: to });
      data = res.data;
      error = res.error;
    } catch (err) {
      error = err;
    }
    if (error) {
      state.busyLoadFailed.add(key);
      throw error;
    }
    state.busyLoadFailed.delete(key);
    if (state.busyMonthTokens[key] !== token) return false; // respuesta obsoleta

    const prefix = key + '-';
    for (const k of Object.keys(state.busyByDate)) {
      if (k.startsWith(prefix)) delete state.busyByDate[k];
    }
    for (const row of (data || [])) {
      const d = String(row.busy_date || '').slice(0, 10);
      if (!isValidDateStr(d)) continue;
      if (!state.busyByDate[d]) state.busyByDate[d] = [];
      state.busyByDate[d].push({ start: Number(row.start_min), end: Number(row.end_min) });
    }
    state.busyLoadedMonths.add(key);
    return true;
  }

  async function refreshBookingBusy({ force = true, silent = true } = {}) {
    if (!state.settings) return false;
    const jobs = [fetchBusyMonth(state.viewYear, state.viewMonth, { force })];
    if (isValidDateStr(state.selectedDate)) {
      const d = parseDateStr(state.selectedDate);
      if (d.getFullYear() !== state.viewYear || d.getMonth() !== state.viewMonth) {
        jobs.push(fetchBusyMonth(d.getFullYear(), d.getMonth(), { force }));
      }
    }
    const results = await Promise.allSettled(jobs);
    const ok = results.every(r => r.status === 'fulfilled' && r.value !== false);
    if (!ok && !silent) {
      showToast('No se pudo actualizar la disponibilidad. Revisa tu conexión e intenta de nuevo.', 'warn');
    }
    return ok;
  }

  function resetBusyCache() {
    state.busyByDate = {};
    state.busyLoadedMonths.clear();
    state.busyLoadFailed.clear();
    state.busyMonthTokens = {};
    state.calLoading = false;
  }

  /**
   * Carga (si hace falta) la disponibilidad de un mes y vuelve a pintar la vista.
   * Muestra el estado de carga en el calendario y en las franjas horarias.
   */
  async function ensureMonthLoaded(year, month, { force = false } = {}) {
    const key = monthKey(year, month);
    if (!force && state.busyLoadedMonths.has(key)) return true;

    state.calLoading = true;
    state.busyLoadFailed.delete(key);
    renderCalendar();
    renderSlots();

    try {
      await fetchBusyMonth(year, month, { force });
    } catch (err) {
      state.calLoading = false;
      state.busyLoadFailed.add(key);
      renderCalendar();
      renderSlots();
      renderLiveSummary();
      showToast(friendlyError(err, 'No se pudo cargar la disponibilidad.'), 'error');
      return false;
    }

    state.calLoading = false;
    renderCalendar();
    renderSlots();
    renderLiveSummary();
    return true;
  }

  async function retryLoadAvailability() {
    const jobs = [ensureMonthLoaded(state.viewYear, state.viewMonth, { force: true })];
    if (isValidDateStr(state.selectedDate)) {
      const d = parseDateStr(state.selectedDate);
      if (d.getFullYear() !== state.viewYear || d.getMonth() !== state.viewMonth) {
        jobs.push(ensureMonthLoaded(d.getFullYear(), d.getMonth(), { force: true }));
      }
    }
    const results = await Promise.allSettled(jobs);
    return results.every(r => r.status === 'fulfilled' && r.value === true);
  }

  async function refreshAfterMutation() {
    resetBusyCache();
    await refreshBookingBusy({ force: true, silent: true });
    renderServices();
    renderCalendar();
    renderSlots();
    renderLiveSummary();
  }

  /* --------------------------------------------------------------------------
     Citas (panel de administración)
     -------------------------------------------------------------------------- */

  function setRefreshButtonLoading(loading) {
    const btn = $('refreshApptsBtn');
    const label = $('refreshApptsLabel');
    if (btn) btn.disabled = loading;
    if (label) label.textContent = loading ? 'Actualizando…' : 'Actualizar';
  }

  async function reloadAdminAppointments({ silent = false } = {}) {
    if (!sb || state.mode !== 'admin') return;
    if (!silent) setRefreshButtonLoading(true);
    try {
      const { data, error } = await sb.from('appointments')
        .select('*')
        .order('appt_date', { ascending: true })
        .order('appt_time', { ascending: true });
      if (error) throw error;
      if (state.mode !== 'admin') return;
      state.appointments = (data || []).map(mapAppointment);
      state.apptLoadedAt = new Date();
      state.apptLoadError = false;
      renderAdminAppointments();
      if (!silent) showToast('Agenda actualizada.');
    } catch (err) {
      if (state.mode !== 'admin') return;
      if (isAuthError(err)) {
        await handleSessionExpired();
        return;
      }
      state.apptLoadError = true;
      renderAdminAppointments();
      if (!silent) showToast(friendlyError(err, 'No se pudieron cargar las citas.'), 'error');
    } finally {
      if (!silent) setRefreshButtonLoading(false);
    }
  }

  /* ==========================================================================
     RENDERIZADO DE LA VISTA DE RESERVAS
     ========================================================================== */

  function renderServices() {
    const container = $('servicesGrid');
    if (!state.services.length) {
      container.innerHTML = `<div class="empty-state" style="grid-column:1/-1">Aún no hay servicios disponibles. La administradora puede agregarlos desde su panel.</div>`;
      return;
    }
    container.innerHTML = state.services.map(srv => {
      const isSelected = srv.id === state.selectedServiceId;
      return `
        <button type="button" class="service-card ${isSelected ? 'selected' : ''}" data-service-id="${escapeHtml(srv.id)}" aria-pressed="${isSelected ? 'true' : 'false'}">
          <div class="service-name">${escapeHtml(srv.name)}</div>
          <div class="service-meta">
            <span>${Number(srv.duration)} min</span>
            <span class="service-price">${formatCOP(srv.price)}</span>
          </div>
        </button>
      `;
    }).join('');
  }

  function renderCalendar() {
    const grid = $('calDaysGrid');
    const label = $('calMonthLabel');
    const statusEl = $('calStatus');
    if (!state.settings) return;

    const key = monthKey(state.viewYear, state.viewMonth);
    const failed = !state.busyLoadedMonths.has(key) && state.busyLoadFailed.has(key);
    const loading = state.calLoading || (!state.busyLoadedMonths.has(key) && !failed);
    const firstDay = new Date(state.viewYear, state.viewMonth, 1);
    const daysInMonth = new Date(state.viewYear, state.viewMonth + 1, 0).getDate();

    label.textContent = firstDay.toLocaleDateString('es-CO', { month: 'long', year: 'numeric' });

    const now = getStudioNow();
    const todayStr = now.date;
    const nowDate = parseDateStr(todayStr);
    const srv = getSelectedService();
    const duration = srv ? srv.duration : 60;

    const prevBtn = $('calPrevBtn');
    const nextBtn = $('calNextBtn');
    const todayBtn = $('calTodayBtn');
    const atCurrentMonth = state.viewYear < nowDate.getFullYear() ||
      (state.viewYear === nowDate.getFullYear() && state.viewMonth <= nowDate.getMonth());
    prevBtn.disabled = loading || (atCurrentMonth && !failed);
    nextBtn.disabled = loading;
    todayBtn.disabled = loading;

    grid.classList.toggle('is-loading', loading);
    grid.setAttribute('aria-busy', loading ? 'true' : 'false');
    statusEl.textContent = loading
      ? 'Cargando disponibilidad…'
      : failed
        ? 'No se pudo cargar la disponibilidad. Toca «Hoy» o cambia de mes para reintentar.'
        : '';

    // Lunes = 0 ... Domingo = 6
    let startOffset = firstDay.getDay() - 1;
    if (startOffset < 0) startOffset = 6;

    let html = '';
    for (let i = 0; i < startOffset; i++) {
      html += `<div class="cal-day empty" aria-hidden="true"></div>`;
    }

    for (let day = 1; day <= daysInMonth; day++) {
      const dateStr = `${state.viewYear}-${pad(state.viewMonth + 1)}-${pad(day)}`;

      if (loading || failed) {
        const lbl = loading ? `${day}: cargando disponibilidad` : `${day}: disponibilidad no cargada`;
        html += `
          <button type="button" class="cal-day status-disabled" disabled aria-label="${lbl}">
            <span class="cal-day-num" aria-hidden="true">${day}</span>
            <span class="cal-dot" aria-hidden="true"></span>
          </button>
        `;
        continue;
      }

      const dayOfWeek = new Date(state.viewYear, state.viewMonth, day).getDay();
      const isPast = dateStr < todayStr;
      const isWorkDay = state.settings.workingDays.includes(dayOfWeek);
      const isSelected = dateStr === state.selectedDate;
      const isToday = dateStr === todayStr;

      let statusClass = 'status-disabled';
      let tooltip = isPast ? 'Día pasado' : 'Día no laborable';

      if (!isPast && isWorkDay) {
        const daySlots = evaluateDaySlots(dateStr, duration, getBusyForDate(dateStr), { now });
        const availCount = daySlots.filter(s => s.status === 'available').length;
        if (availCount === 0) {
          const onlyPast = daySlots.length > 0 && daySlots.every(s => s.status === 'past');
          statusClass = 'status-full';
          tooltip = onlyPast ? 'Ya no quedan horarios disponibles hoy' : 'Lleno (0 horarios disponibles)';
        } else if (availCount <= 3) {
          statusClass = 'status-few';
          tooltip = `Pocos cupos (${availCount} disponible${availCount === 1 ? '' : 's'})`;
        } else {
          statusClass = 'status-avail';
          tooltip = `Disponible (${availCount} horarios libres)`;
        }
      }

      const ariaLabel = `${formatLongDate(dateStr)}: ${tooltip}`;
      html += `
        <button
          type="button"
          class="cal-day ${statusClass} ${isSelected ? 'selected' : ''} ${isToday ? 'today' : ''}"
          data-date="${dateStr}"
          title="${escapeHtml(tooltip)}"
          aria-label="${escapeHtml(ariaLabel)}"
          aria-pressed="${isSelected ? 'true' : 'false'}"
          ${isToday ? 'aria-current="date"' : ''}
          ${statusClass === 'status-disabled' ? 'disabled' : ''}
        >
          <span class="cal-day-num" aria-hidden="true">${day}</span>
          <span class="cal-dot" aria-hidden="true"></span>
        </button>
      `;
    }

    grid.innerHTML = html;
  }

  function renderSlots() {
    const container = $('slotsContainer');
    const dateTitle = $('slotsDateTitle');
    const schedInfo = $('slotsScheduleInfo');
    const s = state.settings;
    const srv = getSelectedService();
    if (!s) return;

    dateTitle.textContent = isValidDateStr(state.selectedDate) ? formatLongDate(state.selectedDate) : '—';
    schedInfo.textContent = `Horario: ${formatTime12h(s.openTime)} – ${formatTime12h(s.closeTime)}` +
      (s.lunchEnabled ? ` · Almuerzo: ${formatTime12h(s.lunchStart)} – ${formatTime12h(s.lunchEnd)}` : '');

    if (!srv) {
      container.innerHTML = `<div class="empty-state">Aún no hay servicios disponibles para reservar.</div>`;
      return;
    }

    const d = parseDateStr(state.selectedDate);
    const selMonthKey = monthKey(d.getFullYear(), d.getMonth());
    if (!state.busyLoadedMonths.has(selMonthKey)) {
      if (state.busyLoadFailed.has(selMonthKey) && !state.calLoading) {
        container.innerHTML = `<div class="empty-state">No se pudo cargar la disponibilidad para este día. <button class="btn btn-secondary btn-sm" type="button" data-action="retry-busy">Reintentar</button></div>`;
      } else {
        container.innerHTML = `<div class="empty-state">Cargando disponibilidad…</div>`;
      }
      return;
    }

    const now = getStudioNow();
    const allSlots = evaluateDaySlots(state.selectedDate, srv.duration, getBusyForDate(state.selectedDate), { now });
    const visibleSlots = state.slotFilter === 'available'
      ? allSlots.filter(x => x.status === 'available')
      : allSlots;

    // Si la hora seleccionada dejó de estar disponible, limpiarla
    if (state.selectedTime) {
      const match = allSlots.find(x => x.time === state.selectedTime && x.status === 'available');
      if (!match) state.selectedTime = '';
    }

    if (allSlots.length === 0) {
      let msg = 'No hay atención programada para esta fecha. Selecciona otro día en el calendario.';
      if (state.selectedDate < now.date) {
        msg = 'Esta fecha ya pasó. Selecciona hoy o un día futuro en el calendario.';
      } else if (!s.workingDays.includes(parseDateStr(state.selectedDate).getDay())) {
        msg = 'Este día no es laborable. Selecciona otro día en el calendario.';
      }
      container.innerHTML = `<div class="empty-state">${msg}</div>`;
      return;
    }

    if (visibleSlots.length === 0) {
      container.innerHTML = `<div class="empty-state">No quedan horarios disponibles para <strong>${escapeHtml(srv.name)}</strong> (${Number(srv.duration)} min) en este día. Prueba con otro día o con un servicio más corto.</div>`;
      return;
    }

    container.innerHTML = `
      <div class="slots-grid">
        ${visibleSlots.map(slot => {
          const isSelected = slot.time === state.selectedTime && slot.status === 'available';
          const isDisabled = slot.status !== 'available';
          const tip = slot.title || slot.label;
          return `
            <button
              type="button"
              class="slot-btn ${slot.status} ${isSelected ? 'selected' : ''}"
              data-time="${slot.time}"
              title="${escapeHtml(tip)}"
              aria-label="${escapeHtml(`${formatTime12h(slot.time)}: ${tip}`)}"
              aria-pressed="${isSelected ? 'true' : 'false'}"
              ${isDisabled ? 'disabled' : ''}
            >
              <span class="slot-time">${formatTime12h(slot.time)}</span>
              <span class="slot-tag">${isSelected ? '→ ' + formatTime12h(slot.endTime) : escapeHtml(slot.label)}</span>
            </button>
          `;
        }).join('')}
      </div>
    `;
  }

  function renderLiveSummary() {
    const srv = getSelectedService();
    $('sumService').textContent = srv ? srv.name : '—';
    $('sumPriceDur').textContent = srv ? `${formatCOP(srv.price)} · ${Number(srv.duration)} min` : '—';
    $('sumDate').textContent = isValidDateStr(state.selectedDate) ? formatLongDate(state.selectedDate) : '—';

    const btn = $('submitBookingBtn');
    const label = $('submitBookingLabel');
    const sumTime = $('sumTime');

    if (state.bookingSubmitting) {
      label.textContent = 'Reservando…';
      btn.disabled = true;
    } else {
      label.textContent = 'Confirmar reserva';
      const canSubmit = Boolean(state.selectedTime && srv && isValidDateStr(state.selectedDate));
      btn.disabled = !canSubmit;
    }

    if (state.selectedTime && srv) {
      const endStr = minToTime(timeToMin(state.selectedTime) + Number(srv.duration));
      sumTime.textContent = `${formatTime12h(state.selectedTime)} – ${formatTime12h(endStr)}`;
    } else {
      sumTime.textContent = 'Selecciona una hora disponible';
    }
  }

  function renderBookingAll() {
    renderStudioBranding();
    renderServices();
    renderCalendar();
    renderSlots();
    renderLiveSummary();
  }

  function clearBookingError() {
    const el = $('bookingError');
    if (!el) return;
    el.textContent = '';
    el.hidden = true;
  }

  function showBookingError(message) {
    const el = $('bookingError');
    if (!el) return;
    el.textContent = message;
    el.hidden = false;
  }

  /* ==========================================================================
     NOTIFICACIONES, MODALES Y PORTAPAPELES
     ========================================================================== */

  function showToast(message, type = 'success') {
    const container = $('toastContainer');
    if (!container) return;
    while (container.children.length >= 4) {
      container.firstElementChild.remove();
    }
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(8px)';
      toast.style.transition = 'all 0.2s ease';
      setTimeout(() => toast.remove(), 220);
    }, 4200);
  }

  function openModal(id, focusSelector) {
    const modal = $(id);
    if (!modal) return;
    if (!state.activeModal) state.focusBeforeModal = document.activeElement;
    document.querySelectorAll('.modal-backdrop.open').forEach(m => {
      if (m !== modal) m.classList.remove('open');
    });
    modal.classList.add('open');
    state.activeModal = modal;
    document.body.classList.add('modal-open');
    requestAnimationFrame(() => {
      const target = (focusSelector && modal.querySelector(focusSelector)) ||
        modal.querySelector('[data-autofocus]') ||
        modal.querySelector('.modal-card');
      if (target && typeof target.focus === 'function') target.focus();
    });
  }

  function closeModal(id) {
    const modal = id ? $(id) : state.activeModal;
    if (!modal) return;
    modal.classList.remove('open');
    if (state.activeModal === modal) state.activeModal = null;
    if (!document.querySelector('.modal-backdrop.open')) {
      document.body.classList.remove('modal-open');
      const prev = state.focusBeforeModal;
      state.focusBeforeModal = null;
      if (prev && typeof prev.focus === 'function' && document.contains(prev)) {
        try { prev.focus(); } catch (err) { /* ignorar */ }
      }
    }
  }

  function openConfirmModal({ title, message, confirmLabel = 'Confirmar', cancelLabel = 'Cancelar', danger = true, onConfirm }) {
    $('confirmModalTitle').textContent = title || 'Confirmar acción';
    $('confirmModalMessage').textContent = message || '';
    $('confirmCancelBtn').textContent = cancelLabel;
    const okBtn = $('confirmOkBtn');
    okBtn.textContent = confirmLabel;
    okBtn.className = `btn btn-sm ${danger ? 'btn-danger' : 'btn-primary'}`;
    state.confirmCallback = typeof onConfirm === 'function' ? onConfirm : null;
    openModal('confirmModal');
  }

  function closeConfirmModal() {
    state.confirmCallback = null;
    closeModal('confirmModal');
  }

  async function runConfirmCallback() {
    const cb = state.confirmCallback;
    if (!cb) {
      closeConfirmModal();
      return;
    }
    const okBtn = $('confirmOkBtn');
    const originalLabel = okBtn.textContent;
    okBtn.disabled = true;
    okBtn.textContent = 'Procesando…';
    try {
      await cb();
    } catch (err) {
      if (isAuthError(err)) {
        await handleSessionExpired();
      } else {
        showToast(friendlyError(err, 'No se pudo completar la acción. Intenta de nuevo.'), 'error');
      }
    } finally {
      okBtn.disabled = false;
      okBtn.textContent = originalLabel;
      state.confirmCallback = null;
      closeModal('confirmModal');
    }
  }

  function copyToClipboard(text, okMessage = 'Resumen copiado al portapapeles.') {
    const fallbackCopy = () => {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.top = '-1000px';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      textarea.setSelectionRange(0, textarea.value.length);
      let copied = false;
      try { copied = document.execCommand('copy'); } catch (err) { copied = false; }
      document.body.removeChild(textarea);
      if (copied) showToast(okMessage);
      else showToast('No se pudo copiar el texto. Selecciónalo y cópialo manualmente.', 'error');
    };

    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text)
        .then(() => showToast(okMessage))
        .catch(fallbackCopy);
    } else {
      fallbackCopy();
    }
  }

  function buildBookingSummaryText(appt) {
    const endStr = minToTime(timeToMin(appt.time) + Number(appt.duration));
    const studio = (state.settings && state.settings.studioName) || DEFAULT_STUDIO_NAME;
    return [
      `Reserva en ${studio}`,
      appt.code ? `Código de reserva: ${appt.code}` : '',
      `Clienta: ${appt.clientName}`,
      `Teléfono: ${appt.clientPhone}`,
      `Fecha: ${formatLongDate(appt.date)}`,
      `Horario: ${formatTime12h(appt.time)} – ${formatTime12h(endStr)}`,
      `Servicio: ${appt.serviceName} (${formatCOP(appt.price)})`,
      appt.notes ? `Notas: ${appt.notes}` : ''
    ].filter(Boolean).join('\n');
  }

  function openSuccessModal(appt) {
    state.lastCreatedAppt = appt;
    const endStr = minToTime(timeToMin(appt.time) + Number(appt.duration));
    const code = appt.code || '';
    const isAdminBooking = state.mode === 'admin';
    $('successModalBody').innerHTML = `
      <p>${isAdminBooking
        ? 'La cita quedó registrada y el horario está bloqueado en la agenda.'
        : 'Tu cita quedó registrada y el espacio está reservado en la agenda.'}</p>
      ${code ? `
      <div class="booking-code-box">
        <span>Código de reserva</span>
        <strong id="successBookingCode">${escapeHtml(code)}</strong>
        <small>Guárdalo o tómale una foto: identifica tu cita.</small>
      </div>` : ''}
      <div class="success-details">
        <div><strong>Clienta:</strong> ${escapeHtml(appt.clientName)}</div>
        <div><strong>Teléfono:</strong> ${escapeHtml(appt.clientPhone)}</div>
        <div><strong>Fecha:</strong> ${escapeHtml(formatLongDate(appt.date))}</div>
        <div><strong>Horario:</strong> ${formatTime12h(appt.time)} – ${formatTime12h(endStr)}</div>
        <div><strong>Servicio:</strong> ${escapeHtml(appt.serviceName)} (${formatCOP(appt.price)})</div>
        ${appt.notes ? `<div><strong>Notas:</strong> ${escapeHtml(appt.notes)}</div>` : ''}
      </div>
      <p class="success-note">${isAdminBooking
        ? 'Puedes cambiar el estado, reprogramar o eliminar esta cita desde la pestaña «Citas».'
        : 'Si necesitas cambiar o cancelar tu cita, comunícate con el estudio y ten a mano tu código de reserva.'}</p>
    `;
    $('successModalTitle').lastChild.textContent = isAdminBooking ? ' Cita registrada' : ' ¡Cita reservada!';
    openModal('bookingSuccessModal');
  }

  /* ==========================================================================
     FLUJO PÚBLICO DE RESERVA
     ========================================================================== */

  function selectService(serviceId) {
    if (!state.services.some(s => s.id === serviceId)) return;
    if (serviceId === state.selectedServiceId) return;
    state.selectedServiceId = serviceId;
    state.selectedTime = '';
    clearBookingError();
    renderServices();
    renderCalendar();
    renderSlots();
    renderLiveSummary();
  }

  async function changeCalendarMonth(delta) {
    const nowDate = parseDateStr(getTodayStr());
    const target = new Date(state.viewYear, state.viewMonth + delta, 1);
    const targetIdx = target.getFullYear() * 12 + target.getMonth();
    const currentIdx = nowDate.getFullYear() * 12 + nowDate.getMonth();
    if (targetIdx < currentIdx) return;

    state.viewYear = target.getFullYear();
    state.viewMonth = target.getMonth();
    renderCalendar();
    renderSlots();
    await ensureMonthLoaded(state.viewYear, state.viewMonth);
  }

  async function goToToday() {
    if (!state.settings) return;
    const today = getTodayStr();
    const isWorkDay = state.settings.workingDays.includes(parseDateStr(today).getDay());
    const target = isWorkDay ? today : getNextWorkingDate(today);
    const d = parseDateStr(target);

    state.selectedDate = target;
    state.selectedTime = '';
    state.viewYear = d.getFullYear();
    state.viewMonth = d.getMonth();
    clearBookingError();
    renderCalendar();
    renderSlots();
    renderLiveSummary();
    await ensureMonthLoaded(d.getFullYear(), d.getMonth());
  }

  function selectCalendarDate(dateStr) {
    if (!state.settings || !isValidDateStr(dateStr)) return;
    const today = getTodayStr();
    const d = parseDateStr(dateStr);
    if (dateStr < today) return;
    if (!state.settings.workingDays.includes(d.getDay())) return;
    if (!state.busyLoadedMonths.has(monthKey(d.getFullYear(), d.getMonth()))) return;

    state.selectedDate = dateStr;
    state.selectedTime = '';
    state.viewYear = d.getFullYear();
    state.viewMonth = d.getMonth();
    clearBookingError();
    renderCalendar();
    renderSlots();
    renderLiveSummary();
  }

  function selectSlot(time) {
    if (!isValidTimeStr(time)) return;
    const srv = getSelectedService();
    if (!srv) return;
    const slots = evaluateDaySlots(state.selectedDate, srv.duration, getBusyForDate(state.selectedDate));
    const match = slots.find(x => x.time === time && x.status === 'available');
    if (!match) return;
    state.selectedTime = time;
    clearBookingError();
    renderSlots();
    renderLiveSummary();
  }

  async function submitBooking(event) {
    if (event) event.preventDefault();
    if (state.bookingSubmitting) return;
    clearBookingError();

    const srv = getSelectedService();
    const name = $('clientName').value.trim().replace(/\s+/g, ' ');
    const phone = $('clientPhone').value.trim();
    const notes = $('clientNotes').value.trim();
    const date = state.selectedDate;
    const time = state.selectedTime;

    if (!srv) { showBookingError('Selecciona un servicio para continuar.'); return; }
    if (!isValidDateStr(date)) { showBookingError('Selecciona una fecha para tu cita.'); return; }
    if (!isValidTimeStr(time)) { showBookingError('Selecciona uno de los horarios disponibles.'); return; }
    if (name.length < 2) {
      showBookingError('Ingresa el nombre de la clienta.');
      $('clientName').focus();
      return;
    }
    if (phone.replace(/\D/g, '').length < 7) {
      showBookingError('Ingresa un teléfono válido (mínimo 7 dígitos).');
      $('clientPhone').focus();
      return;
    }
    if (notes.length > 500) {
      showBookingError('Las notas son demasiado largas (máximo 500 caracteres).');
      $('clientNotes').focus();
      return;
    }

    state.bookingSubmitting = true;
    renderLiveSummary();

    try {
      const { data, error } = await sb.rpc('create_booking', {
        p_service_id: srv.id,
        p_date: date,
        p_time: time,
        p_client_name: name,
        p_client_phone: phone,
        p_notes: notes
      });
      if (error) throw error;

      const row = Array.isArray(data) ? data[0] : data;
      if (!row || !row.id) {
        throw new Error('No se recibió la confirmación de la reserva. Intenta de nuevo.');
      }

      const created = {
        id: row.id,
        code: row.booking_code || '',
        date: String(row.appt_date || date).slice(0, 10),
        time: String(row.appt_time || time).slice(0, 5),
        duration: Number(row.duration) || srv.duration,
        serviceName: row.service_name || srv.name,
        price: Number(row.price) || srv.price,
        status: row.status || 'Confirmada',
        clientName: name,
        clientPhone: phone,
        notes
      };

      $('bookingForm').reset();
      state.selectedTime = '';
      clearBookingError();
      openSuccessModal(created);

      if (state.mode === 'admin') reloadAdminAppointments({ silent: true });
      await refreshAfterMutation();
    } catch (err) {
      const msg = friendlyError(err, 'No se pudo completar la reserva. Intenta de nuevo.');
      showBookingError(msg);

      // Si el horario dejó de estar disponible, actualizar la agenda y limpiar la selección
      const raw = String((err && err.message) || '');
      if (/ya fue reservado|ya pasó|no es válido|se cruza|fuera del horario|no está disponible|seleccionado ya no|no atiende/i.test(raw)) {
        state.selectedTime = '';
        await refreshAfterMutation();
      }
    } finally {
      state.bookingSubmitting = false;
      renderLiveSummary();
    }
  }

  /* ==========================================================================
     NAVEGACIÓN ENTRE VISTAS (PÚBLICA / ACCESO / ADMINISTRACIÓN)
     ========================================================================== */

  function setAdminHash(active) {
    const wantHash = Boolean(active);
    const hasHash = location.hash === '#admin';
    if (wantHash === hasHash) return;

    if (wantHash) {
      state.ignoreHashOnce = true;
      location.hash = '#admin';
      return;
    }

    // Quitar #admin sin recargar la página ni disparar el enrutador
    state.ignoreHashOnce = false;
    try {
      history.replaceState(null, '', location.pathname + location.search);
    } catch (err) { /* probar el respaldo */ }
    if (location.hash === '#admin') {
      state.ignoreHashOnce = true;
      try { location.hash = ''; } catch (err2) { /* ignorar */ }
    }
  }

  function syncViewVisibility() {
    const bookingVisible = state.mode === 'public' || (state.mode === 'admin' && state.adminTab === 'agendar');
    $('view-booking').classList.toggle('active', bookingVisible);
    $('view-admin-login').classList.toggle('active', state.mode === 'login');
    $('view-admin-appointments').classList.toggle('active', state.mode === 'admin' && state.adminTab === 'citas');
    $('view-admin-settings').classList.toggle('active', state.mode === 'admin' && state.adminTab === 'servicios');

    $('publicAdminBtn').hidden = state.mode !== 'public';
    $('adminBar').hidden = state.mode !== 'admin';

    document.querySelectorAll('[data-admin-tab]').forEach(btn => {
      const active = btn.dataset.adminTab === state.adminTab;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
      btn.tabIndex = active ? 0 : -1;
    });

    $('headerStudioSub').textContent = state.mode === 'public'
      ? 'Reserva tu cita en línea'
      : state.mode === 'login'
        ? 'Acceso administración'
        : 'Panel de administración';
  }

  function renderBookingIntro() {
    const el = $('bookingIntro');
    if (!el || !state.settings) return;
    if (state.mode === 'admin') {
      el.innerHTML = `
        <div><strong>Agendar cita manualmente</strong> <span>· La cita se guarda como confirmada y ocupa el horario en la agenda.</span></div>
        <span>Vista de administración</span>`;
    } else {
      el.innerHTML = `
        <div><strong>Agenda en línea de ${escapeHtml(state.settings.studioName)}</strong> <span>· Elige tu servicio, el día y la hora que prefieras.</span></div>
        <span>La disponibilidad se actualiza automáticamente.</span>`;
    }
  }

  async function reloadBookingAvailability() {
    if (!state.settings) return;
    renderServices();
    renderCalendar();
    renderSlots();
    renderLiveSummary();
    const ok = await ensureMonthLoaded(state.viewYear, state.viewMonth);
    if (!ok) return;
    if (isValidDateStr(state.selectedDate)) {
      const d = parseDateStr(state.selectedDate);
      const key = monthKey(d.getFullYear(), d.getMonth());
      if (!state.busyLoadedMonths.has(key)) {
        await ensureMonthLoaded(d.getFullYear(), d.getMonth());
      }
    }
  }

  async function enterPublicMode({ refresh = true } = {}) {
    state.mode = 'public';
    setAdminHash(false);
    syncViewVisibility();
    renderStudioBranding();
    renderBookingIntro();
    if (refresh && state.settings) {
      resetBusyCache();
      ensureSelectedDateValid();
      await reloadBookingAvailability();
    }
  }

  function setLoginBusy(busy) {
    state.loginSubmitting = busy;
    const btn = $('loginSubmitBtn');
    const label = $('loginSubmitLabel');
    if (btn) btn.disabled = busy;
    if (label) label.textContent = busy ? 'Ingresando…' : 'Ingresar';
  }

  function enterLoginMode() {
    state.mode = 'login';
    setAdminHash(true);
    setLoginBusy(false);
    const errEl = $('loginError');
    if (errEl) { errEl.hidden = true; errEl.textContent = ''; }
    $('loginPassword').value = '';
    syncViewVisibility();
    renderStudioBranding();
    renderBookingIntro();
    setTimeout(() => {
      if (state.mode !== 'login') return;
      if (!$('loginEmail').value.trim()) $('loginEmail').focus();
      else $('loginPassword').focus();
    }, 60);
  }

  function resetAdminState() {
    state.isAdmin = false;
    state.session = null;
    state.adminEmail = '';
    state.appointments = [];
    state.apptLoadedAt = null;
    state.apptLoadError = false;
    state.apptRefreshing = false;
    state.apptSearch = '';
    state.apptStatusFilter = 'Todas';
    state.apptScope = 'upcoming';
    state.editingApptId = null;
    if ($('apptSearchInput')) $('apptSearchInput').value = '';
    if ($('apptStatusFilter')) $('apptStatusFilter').value = 'Todas';
    document.querySelectorAll('[data-appt-scope]').forEach(btn => {
      const active = btn.dataset.apptScope === 'upcoming';
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    if ($('adminEmailLabel')) $('adminEmailLabel').textContent = '';
    ['bookingSuccessModal', 'editApptModal', 'confirmModal'].forEach(id => {
      const modal = $(id);
      if (modal && modal.classList.contains('open')) closeModal(id);
    });
  }

  async function refreshAdminTab() {
    if (state.mode !== 'admin') return;
    if (state.adminTab === 'citas') {
      await reloadAdminAppointments({ silent: true });
    } else if (state.adminTab === 'agendar') {
      resetBusyCache();
      ensureSelectedDateValid();
      await reloadBookingAvailability();
    } else if (state.adminTab === 'servicios') {
      renderSettingsForm();
      renderServiceAdminList();
    }
  }

  async function enterAdminMode(tab) {
    if (!(state.isAdmin && state.session)) {
      enterLoginMode();
      return;
    }
    if (tab) state.adminTab = tab;
    if (!['agendar', 'citas', 'servicios'].includes(state.adminTab)) state.adminTab = 'citas';
    state.mode = 'admin';
    setAdminHash(true);
    $('adminEmailLabel').textContent = state.adminEmail || '';
    $('adminEmailLabel').title = state.adminEmail || '';
    syncViewVisibility();
    renderStudioBranding();
    renderBookingIntro();
    await refreshAdminTab();
  }

  async function switchAdminTab(tab) {
    if (!['agendar', 'citas', 'servicios'].includes(tab)) return;
    if (state.mode !== 'admin') return;
    if (state.adminTab === tab) {
      if (tab === 'citas') await reloadAdminAppointments({ silent: false });
      return;
    }
    state.adminTab = tab;
    syncViewVisibility();
    renderBookingIntro();
    await refreshAdminTab();
  }

  async function openAdminArea() {
    if (state.isAdmin && state.session) await enterAdminMode('citas');
    else enterLoginMode();
  }

  async function applyRouteFromHash() {
    if (location.hash === '#admin') {
      if (state.isAdmin && state.session) await enterAdminMode(state.adminTab || 'citas');
      else enterLoginMode();
    } else {
      await enterPublicMode({ refresh: true });
    }
  }

  function isAuthError(err) {
    const raw = String((err && (err.message || err.error_description || err.msg)) || '');
    const code = String((err && (err.code || err.status)) || '');
    return /jwt|token.*expired|not authenticated|invalid claim/i.test(raw) || code === 'PGRST301' || code === '401';
  }

  async function handleSessionExpired() {
    if (state.mode !== 'admin') return;
    resetAdminState();
    try { await sb.auth.signOut(); } catch (err) { /* ignorar */ }
    state.adminTab = 'citas';
    enterLoginMode();
    const errEl = $('loginError');
    errEl.textContent = 'Tu sesión expiró o ya no es válida. Inicia sesión de nuevo.';
    errEl.hidden = false;
  }

  async function verifyAdminSession() {
    try {
      const { data, error } = await sb.rpc('is_admin');
      if (error) return false;
      return data === true;
    } catch (err) {
      return false;
    }
  }

  /* --------------------------------------------------------------------------
     Inicio y cierre de sesión de la administradora
     -------------------------------------------------------------------------- */

  async function handleLoginSubmit(event) {
    if (event) event.preventDefault();
    if (state.loginSubmitting) return;

    const email = $('loginEmail').value.trim();
    const password = $('loginPassword').value;
    const errEl = $('loginError');
    errEl.hidden = true;
    errEl.textContent = '';

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      errEl.textContent = 'Ingresa un correo electrónico válido.';
      errEl.hidden = false;
      $('loginEmail').focus();
      return;
    }
    if (!password) {
      errEl.textContent = 'Ingresa tu contraseña.';
      errEl.hidden = false;
      $('loginPassword').focus();
      return;
    }

    setLoginBusy(true);
    try {
      const { data: authData, error: authError } = await sb.auth.signInWithPassword({ email, password });
      if (authError) throw authError;

      const session = authData && authData.session;
      if (!session) throw new Error('No se pudo iniciar sesión. Intenta de nuevo.');

      const { data: isAdminData, error: adminError } = await sb.rpc('is_admin');
      if (adminError) throw adminError;

      if (isAdminData !== true) {
        try { await sb.auth.signOut(); } catch (err) { /* ignorar */ }
        errEl.innerHTML = 'Esta cuenta no tiene permisos de administradora. El correo debe estar registrado en la tabla <code>admins</code> de Supabase (escrito en minúsculas).';
        errEl.hidden = false;
        return;
      }

      state.session = session;
      state.isAdmin = true;
      state.adminEmail = (session.user && session.user.email) || email;
      $('loginPassword').value = '';
      $('loginForm').reset();
      showToast('Bienvenida de nuevo.');
      await enterAdminMode('citas');
    } catch (err) {
      errEl.textContent = friendlyError(err);
      errEl.hidden = false;
    } finally {
      setLoginBusy(false);
    }
  }

  async function handleLogout() {
    resetAdminState();
    try { await sb.auth.signOut(); } catch (err) { /* ignorar */ }
    state.adminTab = 'citas';
    await enterPublicMode({ refresh: true });
    showToast('Sesión cerrada.');
  }

  /* ==========================================================================
     PANEL DE ADMINISTRACIÓN: CITAS
     ========================================================================== */

  function formatDayMonth(dateStr) {
    const d = parseDateStr(dateStr);
    return d.toLocaleDateString('es-CO', { day: 'numeric', month: 'long' });
  }

  function renderAdminStats() {
    const today = getTodayStr();
    const active = state.appointments.filter(a => ACTIVE_STATUSES.includes(a.status));
    const upcoming = active.filter(a => a.date >= today);
    const todayActive = active.filter(a => a.date === today);
    const revenue = upcoming.reduce((sum, a) => sum + (Number(a.price) || 0), 0);

    $('statUpcoming').textContent = String(upcoming.length);
    $('statToday').textContent = String(todayActive.length);
    $('statTodaySub').textContent = `Hoy, ${formatDayMonth(today)}`;
    $('statRevenue').textContent = formatCOP(revenue);
    $('navActiveCount').textContent = String(upcoming.length);
  }

  function appointmentMatchesSearch(appt, tokens, digitsQuery) {
    const hay = normalizeText([appt.clientName, appt.clientPhone, appt.code, appt.serviceName, appt.notes, appt.date].join(' '));
    if (tokens.every(t => hay.includes(t))) return true;
    if (digitsQuery.length >= 3) {
      const phoneDigits = String(appt.clientPhone || '').replace(/\D/g, '');
      if (phoneDigits.includes(digitsQuery)) return true;
    }
    return false;
  }

  function renderAdminAppointments() {
    renderAdminStats();
    const container = $('appointmentsList');
    if (!container) return;

    if (state.apptLoadError) {
      container.innerHTML = `<div class="empty-state empty-state--error">No se pudieron cargar las citas. Revisa tu conexión y pulsa «Actualizar».</div>`;
      return;
    }
    if (!state.apptLoadedAt && !state.appointments.length) {
      container.innerHTML = `<div class="empty-state">Cargando citas…</div>`;
      return;
    }

    const today = getTodayStr();
    let list = [...state.appointments];

    if (state.apptScope === 'upcoming') list = list.filter(a => a.date >= today);
    else if (state.apptScope === 'today') list = list.filter(a => a.date === today);

    if (state.apptStatusFilter !== 'Todas') {
      list = list.filter(a => a.status === state.apptStatusFilter);
    }

    const query = normalizeText(state.apptSearch.trim());
    const tokens = query.split(/\s+/).filter(Boolean);
    if (tokens.length) {
      const digitsQuery = query.replace(/[^\d]/g, '');
      list = list.filter(a => appointmentMatchesSearch(a, tokens, digitsQuery));
    }

    const dir = state.apptScope === 'all' ? -1 : 1;
    list.sort((a, b) => dir * (
      `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`) ||
      a.clientName.localeCompare(b.clientName)
    ));

    if (!list.length) {
      let msg;
      if (!state.appointments.length) {
        msg = 'Aún no hay citas registradas. Puedes agendar la primera desde la pestaña «Agendar cita» o compartir la página para que tus clientas reserven solas.';
      } else if (state.apptScope === 'today' && !state.apptSearch.trim() && state.apptStatusFilter === 'Todas') {
        msg = 'No hay citas agendadas para hoy.';
      } else {
        msg = 'No se encontraron citas con los filtros actuales. Prueba cambiando el alcance, el estado o la búsqueda.';
      }
      container.innerHTML = `<div class="empty-state">${msg}</div>`;
      return;
    }

    container.innerHTML = list.map(appt => {
      const statusKey = appt.status.toLowerCase();
      const endStr = minToTime(timeToMin(appt.time) + Number(appt.duration));
      return `
        <article class="appt-card status-${escapeHtml(statusKey)}" data-appt-id="${escapeHtml(appt.id)}">
          <div class="appt-info">
            <div class="appt-top">
              <span class="appt-client">${escapeHtml(appt.clientName)}</span>
              <span class="badge badge-${escapeHtml(statusKey)}">${escapeHtml(appt.status)}</span>
              ${appt.code ? `<span class="appt-code" title="Código de reserva">Código ${escapeHtml(appt.code)}</span>` : ''}
            </div>
            <div class="appt-details">
              <span>${META_ICONS.date} ${escapeHtml(formatLongDate(appt.date))}</span>
              <span>${META_ICONS.time} ${formatTime12h(appt.time)} – ${formatTime12h(endStr)}</span>
              <span>${META_ICONS.service} ${escapeHtml(appt.serviceName)} · ${formatCOP(appt.price)}</span>
              <span>${META_ICONS.phone} ${escapeHtml(appt.clientPhone)}</span>
            </div>
            ${appt.notes ? `<div class="appt-notes">${META_ICONS.notes} ${escapeHtml(appt.notes)}</div>` : ''}
          </div>
          <div class="appt-actions">
            <select class="status-select" data-action="status" data-id="${escapeHtml(appt.id)}" aria-label="Cambiar estado de la cita de ${escapeHtml(appt.clientName)}">
              ${APPT_STATUSES.map(st =>
                `<option value="${st}" ${appt.status === st ? 'selected' : ''}>${st}</option>`
              ).join('')}
            </select>
            <button class="btn btn-secondary btn-sm" type="button" data-action="edit" data-id="${escapeHtml(appt.id)}">Editar</button>
            <button class="btn btn-danger btn-sm" type="button" data-action="delete" data-id="${escapeHtml(appt.id)}">Eliminar</button>
          </div>
        </article>
      `;
    }).join('');
  }

  async function handleStatusChange(select) {
    const id = select.dataset.id;
    const newStatus = select.value;
    const appt = state.appointments.find(a => a.id === id);
    if (!appt || appt.status === newStatus) return;

    const prev = appt.status;
    select.disabled = true;
    try {
      const { data, error } = await sb.from('appointments')
        .update({ status: newStatus })
        .eq('id', id)
        .select('*')
        .single();
      if (error) throw error;

      const updated = mapAppointment(data);
      const idx = state.appointments.findIndex(a => a.id === id);
      if (idx >= 0) state.appointments[idx] = updated;
      renderAdminAppointments();
      resetBusyCache();
      showToast(`Estado de la cita actualizado a «${newStatus}».`);
    } catch (err) {
      if (isAuthError(err)) {
        await handleSessionExpired();
        return;
      }
      select.value = prev;
      select.disabled = false;
      showToast(friendlyError(err, 'No se pudo cambiar el estado de la cita.'), 'error');
    }
  }

  function requestDeleteAppointment(appt) {
    if (!appt) return;
    const endStr = minToTime(timeToMin(appt.time) + Number(appt.duration));
    openConfirmModal({
      title: 'Eliminar cita',
      message: `¿Seguro que quieres eliminar la cita de ${appt.clientName} del ${formatLongDate(appt.date)} (${formatTime12h(appt.time)} – ${formatTime12h(endStr)})? Esta acción no se puede deshacer y el horario quedará libre.`,
      confirmLabel: 'Eliminar cita',
      cancelLabel: 'Cancelar',
      danger: true,
      onConfirm: async () => {
        const { error } = await sb.from('appointments').delete().eq('id', appt.id);
        if (error) throw error;
        state.appointments = state.appointments.filter(a => a.id !== appt.id);
        renderAdminAppointments();
        resetBusyCache();
        showToast('Cita eliminada. El horario quedó libre.');
      }
    });
  }

  /* --------------------------------------------------------------------------
     Edición / reprogramación de una cita
     -------------------------------------------------------------------------- */

  function renderEditTimeOptions(appt, dateStr, preferredTime) {
    const select = $('editApptTime');
    const info = $('editApptTimeInfo');
    const saveBtn = $('editApptSaveBtn');
    const today = getTodayStr();
    const isSameDate = dateStr === appt.date;

    if (!isValidDateStr(dateStr)) {
      select.innerHTML = '<option value="">Elige una fecha</option>';
      select.disabled = true;
      saveBtn.disabled = true;
      info.classList.add('error');
      info.textContent = 'Elige una fecha válida.';
      return;
    }

    const others = state.appointments
      .filter(a => a.id !== appt.id && a.date === dateStr && ACTIVE_STATUSES.includes(a.status))
      .map(a => ({ start: timeToMin(a.time), end: timeToMin(a.time) + Number(a.duration) }));

    const slots = evaluateDaySlots(dateStr, appt.duration, others);
    const options = slots
      .filter(s => s.status === 'available')
      .map(s => ({ value: s.time, label: `${formatTime12h(s.time)} – ${formatTime12h(s.endTime)}` }));

    // Si se mantiene la fecha original, permitir conservar la hora actual
    // aunque ya haya pasado (para poder editar solo los datos de contacto).
    if (isSameDate && !options.some(o => o.value === appt.time)) {
      const endStr = minToTime(timeToMin(appt.time) + Number(appt.duration));
      options.unshift({
        value: appt.time,
        label: `${formatTime12h(appt.time)} – ${formatTime12h(endStr)} (hora actual)`
      });
    }

    if (!options.length) {
      select.innerHTML = '<option value="">Sin horarios disponibles</option>';
      select.disabled = true;
      saveBtn.disabled = true;
      info.classList.add('error');
      info.textContent = dateStr < today
        ? 'La fecha ya pasó. Elige una fecha de hoy en adelante.'
        : 'No quedan horarios libres para este servicio en esa fecha. Prueba con otro día.';
      return;
    }

    select.disabled = false;
    saveBtn.disabled = false;
    info.classList.remove('error');
    select.innerHTML = options
      .map(o => `<option value="${o.value}">${escapeHtml(o.label)}</option>`)
      .join('');
    select.value = (preferredTime && options.some(o => o.value === preferredTime))
      ? preferredTime
      : options[0].value;

    if (isSameDate) {
      info.textContent = `Puedes mantener la fecha y hora actuales o elegir otro horario libre para ${formatLongDate(dateStr)}.`;
    } else {
      info.textContent = `${options.length} horario${options.length === 1 ? '' : 's'} libre${options.length === 1 ? '' : 's'} para ${formatLongDate(dateStr)}.`;
    }
  }

  function openEditModal(appt) {
    if (!appt) return;
    state.editingApptId = appt.id;
    $('editApptTitle').textContent = appt.code ? `Editar cita · ${appt.code}` : 'Editar cita';
    $('editApptServiceInfo').innerHTML = `
      <div class="summary-item">
        <span>Servicio</span>
        <strong>${escapeHtml(appt.serviceName)}</strong>
      </div>
      <div class="summary-item">
        <span>Duración y valor</span>
        <strong>${Number(appt.duration)} min · ${formatCOP(appt.price)}</strong>
      </div>
    `;
    $('editApptName').value = appt.clientName;
    $('editApptPhone').value = appt.clientPhone || '';
    const dateInput = $('editApptDate');
    const today = getTodayStr();
    dateInput.min = appt.date < today ? appt.date : today;
    dateInput.value = appt.date;
    $('editApptNotes').value = appt.notes || '';
    renderEditTimeOptions(appt, appt.date, appt.time);
    openModal('editApptModal', '#editApptName');
  }

  function closeEditModal() {
    state.editingApptId = null;
    state.editTimeReqId += 1;
    closeModal('editApptModal');
  }

  function handleEditDateChange() {
    const appt = state.appointments.find(a => a.id === state.editingApptId);
    if (!appt) return;
    renderEditTimeOptions(appt, $('editApptDate').value, '');
  }

  async function handleEditSubmit(event) {
    if (event) event.preventDefault();
    const appt = state.appointments.find(a => a.id === state.editingApptId);
    if (!appt) { closeEditModal(); return; }

    const name = $('editApptName').value.trim().replace(/\s+/g, ' ');
    const phone = $('editApptPhone').value.trim();
    const date = $('editApptDate').value;
    const time = $('editApptTime').value;
    const notes = $('editApptNotes').value.trim();
    const saveBtn = $('editApptSaveBtn');

    if (name.length < 2) {
      showToast('Ingresa el nombre de la clienta.', 'warn');
      $('editApptName').focus();
      return;
    }
    if (phone.replace(/\D/g, '').length < 7) {
      showToast('Ingresa un teléfono válido (mínimo 7 dígitos).', 'warn');
      $('editApptPhone').focus();
      return;
    }
    if (!isValidDateStr(date)) {
      showToast('Elige una fecha válida.', 'warn');
      $('editApptDate').focus();
      return;
    }
    if (!isValidTimeStr(time)) {
      showToast('Elige un horario disponible.', 'warn');
      $('editApptTime').focus();
      return;
    }
    if (notes.length > 500) {
      showToast('Las notas son demasiado largas (máximo 500 caracteres).', 'warn');
      $('editApptNotes').focus();
      return;
    }

    const originalLabel = saveBtn.textContent;
    saveBtn.disabled = true;
    saveBtn.textContent = 'Guardando…';

    try {
      const { data, error } = await sb.from('appointments')
        .update({
          client_name: name,
          client_phone: phone,
          notes: notes,
          appt_date: date,
          appt_time: time
        })
        .eq('id', appt.id)
        .select('*')
        .single();
      if (error) throw error;

      const updated = mapAppointment(data);
      const idx = state.appointments.findIndex(a => a.id === appt.id);
      if (idx >= 0) state.appointments[idx] = updated;

      state.editingApptId = null;
      closeModal('editApptModal');
      renderAdminAppointments();
      resetBusyCache();
      showToast('Cita actualizada correctamente.');
    } catch (err) {
      if (isAuthError(err)) {
        closeEditModal();
        await handleSessionExpired();
        return;
      }
      showToast(friendlyError(err, 'No se pudo actualizar la cita.'), 'error');
      const raw = String((err && err.message) || '');
      if (/se cruza|ya fue reservado|no disponible|no es válido/i.test(raw)) {
        await reloadAdminAppointments({ silent: true });
        const fresh = state.appointments.find(a => a.id === appt.id);
        if (fresh && state.editingApptId === appt.id) {
          renderEditTimeOptions(fresh, $('editApptDate').value, $('editApptTime').value);
        }
      }
    } finally {
      saveBtn.textContent = originalLabel;
      saveBtn.disabled = Boolean($('editApptTime').disabled);
    }
  }

  /* ==========================================================================
     PANEL DE ADMINISTRACIÓN: HORARIO, ESTUDIO Y SERVICIOS
     ========================================================================== */

  function renderSettingsForm() {
    if (!state.settings) return;
    $('cfgStudioName').value = state.settings.studioName;
    $('cfgOpenTime').value = state.settings.openTime;
    $('cfgCloseTime').value = state.settings.closeTime;
    $('cfgSlotStep').value = String(state.settings.slotStep);
    $('cfgLunchEnabled').checked = state.settings.lunchEnabled;
    $('cfgLunchStart').value = state.settings.lunchStart;
    $('cfgLunchEnd').value = state.settings.lunchEnd;
    state.draftWorkingDays = [...state.settings.workingDays];
    renderDayChips();
    syncLunchInputs();
  }

  function renderDayChips() {
    $('cfgDaysToggle').innerHTML = DAY_NAMES.map(d => {
      const active = state.draftWorkingDays.includes(d.idx);
      return `<button type="button" class="day-chip ${active ? 'active' : ''}" data-day-idx="${d.idx}" aria-pressed="${active ? 'true' : 'false'}" aria-label="${d.full}">${d.label}</button>`;
    }).join('');
  }

  function syncLunchInputs() {
    const enabled = $('cfgLunchEnabled').checked;
    $('lunchTimesRow').style.opacity = enabled ? '1' : '0.45';
    $('cfgLunchStart').disabled = !enabled;
    $('cfgLunchEnd').disabled = !enabled;
  }

  function toggleDraftDay(idx) {
    if (!Number.isInteger(idx) || idx < 0 || idx > 6) return;
    if (state.draftWorkingDays.includes(idx)) {
      state.draftWorkingDays = state.draftWorkingDays.filter(d => d !== idx);
    } else {
      state.draftWorkingDays = [...state.draftWorkingDays, idx];
    }
    renderDayChips();
  }

  async function handleSettingsSubmit(event) {
    if (event) event.preventDefault();
    if (state.mode !== 'admin') return;

    const studioName = $('cfgStudioName').value.trim().replace(/\s+/g, ' ');
    const openTime = $('cfgOpenTime').value;
    const closeTime = $('cfgCloseTime').value;
    const slotStep = Number($('cfgSlotStep').value) === 60 ? 60 : 30;
    const lunchEnabled = $('cfgLunchEnabled').checked;
    const lunchStart = $('cfgLunchStart').value;
    const lunchEnd = $('cfgLunchEnd').value;
    const workingDays = [...new Set(state.draftWorkingDays)].sort((a, b) => a - b);

    if (studioName.length < 2 || studioName.length > 80) {
      showToast('El nombre del estudio debe tener entre 2 y 80 caracteres.', 'warn');
      $('cfgStudioName').focus();
      return;
    }
    if (!isValidTimeStr(openTime) || !isValidTimeStr(closeTime)) {
      showToast('Ingresa una hora de apertura y de cierre válidas.', 'warn');
      $('cfgOpenTime').focus();
      return;
    }
    if (timeToMin(openTime) >= timeToMin(closeTime)) {
      showToast('La hora de cierre debe ser posterior a la hora de apertura.', 'warn');
      $('cfgCloseTime').focus();
      return;
    }
    if (lunchEnabled) {
      if (!isValidTimeStr(lunchStart) || !isValidTimeStr(lunchEnd)) {
        showToast('Ingresa una hora de inicio y de fin válidas para el almuerzo.', 'warn');
        $('cfgLunchStart').focus();
        return;
      }
      if (timeToMin(lunchStart) >= timeToMin(lunchEnd)) {
        showToast('El fin del almuerzo debe ser posterior a su inicio.', 'warn');
        $('cfgLunchEnd').focus();
        return;
      }
      if (timeToMin(lunchStart) < timeToMin(openTime) || timeToMin(lunchEnd) > timeToMin(closeTime)) {
        showToast('La pausa de almuerzo debe estar dentro del horario de atención.', 'warn');
        $('cfgLunchStart').focus();
        return;
      }
    }
    if (!workingDays.length) {
      showToast('Selecciona al menos un día laborable.', 'warn');
      return;
    }

    const btn = $('saveSettingsBtn');
    const originalLabel = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Guardando…';

    try {
      const payload = {
        studio_name: studioName,
        open_time: openTime,
        close_time: closeTime,
        slot_step: slotStep,
        lunch_enabled: lunchEnabled,
        lunch_start: isValidTimeStr(lunchStart) ? lunchStart : state.settings.lunchStart,
        lunch_end: isValidTimeStr(lunchEnd) ? lunchEnd : state.settings.lunchEnd,
        working_days: workingDays,
        updated_at: new Date().toISOString()
      };
      const { data, error } = await sb.from('settings')
        .update(payload)
        .eq('id', 1)
        .select('*')
        .single();
      if (error) throw error;

      state.settings = mapSettings(data);
      resetBusyCache();
      ensureSelectedDateValid();
      renderStudioBranding();
      renderBookingIntro();
      renderSettingsForm();
      renderServices();
      renderCalendar();
      renderSlots();
      renderLiveSummary();
      showToast('Configuración guardada. La página pública ya muestra los cambios.');
    } catch (err) {
      if (isAuthError(err)) {
        await handleSessionExpired();
        return;
      }
      showToast(friendlyError(err, 'No se pudo guardar la configuración.'), 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = originalLabel;
    }
  }

  /* --------------------------------------------------------------------------
     Catálogo de servicios (agregar, editar, eliminar y ordenar)
     -------------------------------------------------------------------------- */

  function sortedServices() {
    return [...state.services].sort((a, b) => a.sortOrder - b.sortOrder);
  }

  function renderServiceAdminList() {
    const container = $('serviceAdminList');
    if (!container) return;
    const list = sortedServices();
    if (!list.length) {
      container.innerHTML = `<div class="empty-state">Aún no hay servicios. Agrega el primero con el formulario de arriba.</div>`;
      return;
    }
    container.innerHTML = list.map((srv, i) => `
      <div class="service-admin-item">
        <div>
          <strong>${escapeHtml(srv.name)}</strong>
          <div style="font-size:0.8rem;color:var(--text-muted)">${Number(srv.duration)} min · ${formatCOP(srv.price)}</div>
        </div>
        <div style="display:flex;gap:0.4rem;flex-wrap:wrap;justify-content:flex-end">
          <button class="btn btn-secondary btn-sm" type="button" data-srv-action="up" data-id="${escapeHtml(srv.id)}" ${i === 0 ? 'disabled' : ''} aria-label="Subir ${escapeHtml(srv.name)}" title="Subir">↑</button>
          <button class="btn btn-secondary btn-sm" type="button" data-srv-action="down" data-id="${escapeHtml(srv.id)}" ${i === list.length - 1 ? 'disabled' : ''} aria-label="Bajar ${escapeHtml(srv.name)}" title="Bajar">↓</button>
          <button class="btn btn-secondary btn-sm" type="button" data-srv-action="edit" data-id="${escapeHtml(srv.id)}">Editar</button>
          <button class="btn btn-danger btn-sm" type="button" data-srv-action="delete" data-id="${escapeHtml(srv.id)}">Eliminar</button>
        </div>
      </div>
    `).join('');
  }

  function resetServiceForm() {
    $('serviceAdminForm').reset();
    $('editServiceId').value = '';
    $('srvDuration').value = '60';
    $('srvPrice').value = '45000';
    $('saveServiceBtn').textContent = 'Agregar servicio';
    $('saveServiceBtn').disabled = false;
    $('cancelEditServiceBtn').hidden = true;
  }

  function startEditService(serviceId) {
    const srv = state.services.find(s => s.id === serviceId);
    if (!srv) return;
    $('editServiceId').value = srv.id;
    $('srvName').value = srv.name;
    $('srvDuration').value = String(srv.duration);
    $('srvPrice').value = String(srv.price);
    $('saveServiceBtn').textContent = 'Guardar cambios';
    $('cancelEditServiceBtn').hidden = false;
    $('srvName').focus();
    $('srvName').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  function refreshServicesUI() {
    state.services.sort((a, b) => a.sortOrder - b.sortOrder);
    if (!state.services.some(s => s.id === state.selectedServiceId)) {
      state.selectedServiceId = (state.services[1] || state.services[0])?.id || '';
      state.selectedTime = '';
    }
    renderServiceAdminList();
    renderServices();
    renderCalendar();
    renderSlots();
    renderLiveSummary();
  }

  async function reloadServicesFromServer() {
    const { data, error } = await sb.from('services')
      .select('*')
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true });
    if (error) throw error;
    state.services = (data || []).map(mapService).sort((a, b) => a.sortOrder - b.sortOrder);
    refreshServicesUI();
  }

  async function handleServiceSubmit(event) {
    if (event) event.preventDefault();
    if (state.mode !== 'admin') return;

    const editId = $('editServiceId').value;
    const name = $('srvName').value.trim().replace(/\s+/g, ' ');
    const duration = Number($('srvDuration').value);
    const price = Number($('srvPrice').value);

    if (name.length < 2 || name.length > 80) {
      showToast('El nombre del servicio debe tener entre 2 y 80 caracteres.', 'warn');
      $('srvName').focus();
      return;
    }
    if (!Number.isInteger(duration) || duration < 15 || duration > 300) {
      showToast('La duración debe ser un número entero entre 15 y 300 minutos.', 'warn');
      $('srvDuration').focus();
      return;
    }
    if (!Number.isInteger(price) || price < 0) {
      showToast('Ingresa un precio válido en pesos (sin puntos ni comas).', 'warn');
      $('srvPrice').focus();
      return;
    }

    const btn = $('saveServiceBtn');
    btn.disabled = true;
    btn.textContent = editId ? 'Guardando…' : 'Agregando…';

    try {
      if (editId) {
        const { data, error } = await sb.from('services')
          .update({ name, duration, price })
          .eq('id', editId)
          .select('*')
          .single();
        if (error) throw error;
        const updated = mapService(data);
        const idx = state.services.findIndex(s => s.id === editId);
        if (idx >= 0) state.services[idx] = updated;
        showToast('Servicio actualizado. Las citas ya agendadas conservan su nombre, duración y precio anteriores.');
      } else {
        const nextOrder = state.services.reduce((max, s) => Math.max(max, s.sortOrder), 0) + 1;
        const { data, error } = await sb.from('services')
          .insert({ name, duration, price, sort_order: nextOrder })
          .select('*')
          .single();
        if (error) throw error;
        state.services.push(mapService(data));
        showToast('Servicio agregado. Ya aparece en la página de reservas.');
      }

      resetServiceForm();
      refreshServicesUI();
    } catch (err) {
      if (isAuthError(err)) {
        await handleSessionExpired();
        return;
      }
      showToast(friendlyError(err, 'No se pudo guardar el servicio.'), 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = $('editServiceId').value ? 'Guardar cambios' : 'Agregar servicio';
    }
  }

  function requestDeleteService(srv) {
    if (!srv) return;
    openConfirmModal({
      title: 'Eliminar servicio',
      message: `¿Seguro que quieres eliminar «${srv.name}» del catálogo? Las citas ya agendadas con este servicio se conservarán con su nombre, duración y precio.`,
      confirmLabel: 'Eliminar servicio',
      danger: true,
      onConfirm: async () => {
        const { error } = await sb.from('services').delete().eq('id', srv.id);
        if (error) throw error;
        state.services = state.services.filter(s => s.id !== srv.id);
        if (state.selectedServiceId === srv.id) state.selectedTime = '';
        if ($('editServiceId').value === srv.id) resetServiceForm();
        refreshServicesUI();
        showToast('Servicio eliminado del catálogo.');
      }
    });
  }

  async function moveService(serviceId, direction) {
    const list = sortedServices();
    const idx = list.findIndex(s => s.id === serviceId);
    const swapIdx = idx + direction;
    if (idx < 0 || swapIdx < 0 || swapIdx >= list.length) return;

    [list[idx], list[swapIdx]] = [list[swapIdx], list[idx]];
    const updates = [];
    list.forEach((srv, i) => {
      if (srv.sortOrder !== i + 1) updates.push({ id: srv.id, sortOrder: i + 1 });
    });

    try {
      for (const u of updates) {
        const { error } = await sb.from('services').update({ sort_order: u.sortOrder }).eq('id', u.id);
        if (error) throw error;
      }
      state.services = list.map((srv, i) => ({ ...srv, sortOrder: i + 1 }));
      refreshServicesUI();
      showToast('Orden de los servicios actualizado.');
    } catch (err) {
      if (isAuthError(err)) {
        await handleSessionExpired();
        return;
      }
      showToast(friendlyError(err, 'No se pudo cambiar el orden de los servicios.'), 'error');
      try {
        await reloadServicesFromServer();
      } catch (err2) {
        refreshServicesUI();
      }
    }
  }

  /* ==========================================================================
     EVENTOS DE LA INTERFAZ
     ========================================================================== */

  async function refreshVisibleData() {
    if (!state.ready) return;

    if (state.mode === 'admin' && state.adminTab === 'citas') {
      if (!state.apptRefreshing) {
        state.apptRefreshing = true;
        try { await reloadAdminAppointments({ silent: true }); }
        finally { state.apptRefreshing = false; }
      }
      return;
    }
    // No recargar mientras la administradora edita el horario o los servicios
    if (state.mode === 'admin' && state.adminTab === 'servicios') return;

    if (state.settings && $('view-booking').classList.contains('active')) {
      const ok = await refreshBookingBusy({ force: true, silent: true });
      if (ok) {
        renderCalendar();
        renderSlots();
        renderLiveSummary();
      }
    }
  }

  function bindEvents() {
    // Pantallas de configuración / error
    $('setupReloadBtn').addEventListener('click', () => location.reload());
    $('errorRetryBtn').addEventListener('click', () => location.reload());

    // Cabecera
    $('publicAdminBtn').addEventListener('click', openAdminArea);
    $('logoutBtn').addEventListener('click', handleLogout);
    document.querySelectorAll('[data-admin-tab]').forEach(btn => {
      btn.addEventListener('click', () => switchAdminTab(btn.dataset.adminTab));
    });

    // Reserva: selección de servicio
    $('servicesGrid').addEventListener('click', e => {
      const card = e.target.closest('[data-service-id]');
      if (card) selectService(card.dataset.serviceId);
    });

    // Calendario
    $('calPrevBtn').addEventListener('click', () => changeCalendarMonth(-1));
    $('calNextBtn').addEventListener('click', () => changeCalendarMonth(1));
    $('calTodayBtn').addEventListener('click', goToToday);
    $('calDaysGrid').addEventListener('click', e => {
      const dayBtn = e.target.closest('.cal-day[data-date]');
      if (!dayBtn || dayBtn.disabled) return;
      selectCalendarDate(dayBtn.dataset.date);
    });

    // Franjas horarias
    $('slotsContainer').addEventListener('click', e => {
      if (e.target.closest('[data-action="retry-busy"]')) {
        retryLoadAvailability();
        return;
      }
      const slotBtn = e.target.closest('.slot-btn[data-time]');
      if (!slotBtn || slotBtn.disabled) return;
      selectSlot(slotBtn.dataset.time);
    });
    document.querySelectorAll('[data-slot-filter]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.slotFilter = btn.dataset.slotFilter === 'available' ? 'available' : 'all';
        document.querySelectorAll('[data-slot-filter]').forEach(b => {
          const active = b === btn;
          b.classList.toggle('active', active);
          b.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
        renderSlots();
      });
    });

    // Formulario de reserva
    $('bookingForm').addEventListener('submit', submitBooking);
    ['clientName', 'clientPhone', 'clientNotes'].forEach(id => {
      $(id).addEventListener('input', () => {
        if (!$('bookingError').hidden) clearBookingError();
      });
    });

    // Modal de éxito
    $('modalDoneBtn').addEventListener('click', () => closeModal('bookingSuccessModal'));
    $('closeSuccessModalBtn').addEventListener('click', () => closeModal('bookingSuccessModal'));
    $('modalCopyBtn').addEventListener('click', () => {
      if (state.lastCreatedAppt) {
        copyToClipboard(buildBookingSummaryText(state.lastCreatedAppt), 'Detalles de la reserva copiados al portapapeles.');
      }
    });

    // Acceso administración
    $('loginForm').addEventListener('submit', handleLoginSubmit);
    $('backToPublicBtn').addEventListener('click', () => enterPublicMode({ refresh: true }));

    // Panel de citas
    $('refreshApptsBtn').addEventListener('click', () => reloadAdminAppointments({ silent: false }));
    document.querySelectorAll('[data-appt-scope]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.apptScope = btn.dataset.apptScope;
        document.querySelectorAll('[data-appt-scope]').forEach(b => {
          const active = b === btn;
          b.classList.toggle('active', active);
          b.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
        renderAdminAppointments();
      });
    });
    $('apptStatusFilter').addEventListener('change', e => {
      state.apptStatusFilter = e.target.value;
      renderAdminAppointments();
    });
    $('apptSearchInput').addEventListener('input', e => {
      state.apptSearch = e.target.value;
      renderAdminAppointments();
    });
    $('appointmentsList').addEventListener('change', e => {
      const sel = e.target.closest('select[data-action="status"]');
      if (sel) handleStatusChange(sel);
    });
    $('appointmentsList').addEventListener('click', e => {
      const btn = e.target.closest('button[data-action]');
      if (!btn) return;
      const appt = state.appointments.find(a => a.id === btn.dataset.id);
      if (!appt) return;
      if (btn.dataset.action === 'edit') openEditModal(appt);
      else if (btn.dataset.action === 'delete') requestDeleteAppointment(appt);
    });

    // Modal de edición / reprogramación
    $('editApptForm').addEventListener('submit', handleEditSubmit);
    $('editApptDate').addEventListener('change', handleEditDateChange);
    $('editApptCloseBtn').addEventListener('click', closeEditModal);
    $('editApptCancelBtn').addEventListener('click', closeEditModal);

    // Modal de confirmación genérico
    $('confirmOkBtn').addEventListener('click', runConfirmCallback);
    $('confirmCancelBtn').addEventListener('click', closeConfirmModal);
    $('confirmCloseBtn').addEventListener('click', closeConfirmModal);

    // Clic fuera de la tarjeta para cerrar modales
    ['bookingSuccessModal', 'editApptModal', 'confirmModal'].forEach(id => {
      const backdrop = $(id);
      backdrop.addEventListener('mousedown', e => {
        if (e.target !== backdrop) return;
        if (id === 'confirmModal') closeConfirmModal();
        else if (id === 'editApptModal') closeEditModal();
        else closeModal(id);
      });
    });

    // Teclado: Escape cierra el modal activo y Tab queda atrapado dentro
    document.addEventListener('keydown', e => {
      if (!state.activeModal) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        const id = state.activeModal.id;
        if (id === 'confirmModal') closeConfirmModal();
        else if (id === 'editApptModal') closeEditModal();
        else closeModal(id);
        return;
      }
      if (e.key === 'Tab') {
        const focusables = Array.from(state.activeModal.querySelectorAll(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )).filter(el => el.getClientRects().length > 0);
        if (!focusables.length) { e.preventDefault(); return; }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const current = document.activeElement;
        const card = state.activeModal.querySelector('.modal-card');
        if (e.shiftKey) {
          if (current === first || current === card || !state.activeModal.contains(current)) {
            e.preventDefault();
            last.focus();
          }
        } else if (current === last || current === card || !state.activeModal.contains(current)) {
          e.preventDefault();
          first.focus();
        }
      }
    });

    // Configuración: horario y estudio
    $('settingsForm').addEventListener('submit', handleSettingsSubmit);
    $('cfgLunchEnabled').addEventListener('change', syncLunchInputs);
    $('cfgDaysToggle').addEventListener('click', e => {
      const chip = e.target.closest('.day-chip[data-day-idx]');
      if (chip) toggleDraftDay(Number(chip.dataset.dayIdx));
    });

    // Configuración: catálogo de servicios
    $('serviceAdminForm').addEventListener('submit', handleServiceSubmit);
    $('cancelEditServiceBtn').addEventListener('click', resetServiceForm);
    $('serviceAdminList').addEventListener('click', e => {
      const btn = e.target.closest('button[data-srv-action]');
      if (!btn || btn.disabled) return;
      const srv = state.services.find(s => s.id === btn.dataset.id);
      if (!srv) return;
      const action = btn.dataset.srvAction;
      if (action === 'edit') startEditService(srv.id);
      else if (action === 'delete') requestDeleteService(srv);
      else if (action === 'up') moveService(srv.id, -1);
      else if (action === 'down') moveService(srv.id, 1);
    });

    // Navegación por hash (#admin)
    window.addEventListener('hashchange', () => {
      if (state.ignoreHashOnce) { state.ignoreHashOnce = false; return; }
      if (!state.ready) return;
      applyRouteFromHash();
    });

    // Actualización automática cada 45 segundos y al volver a la pestaña
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') refreshVisibleData();
    });
    setInterval(() => {
      if (document.visibilityState === 'visible') refreshVisibleData();
    }, 45000);
  }

  /* ==========================================================================
     INICIALIZACIÓN
     ========================================================================== */

  async function init() {
    const yearEl = $('footerYear');
    if (yearEl) yearEl.textContent = String(getStudioNow().date).slice(0, 4);

    // 1. ¿Está configurado Supabase en config.js?
    if (!isConfigured()) {
      showOnlyScreen('setupScreen');
      const reloadBtn = $('setupReloadBtn');
      if (reloadBtn) reloadBtn.addEventListener('click', () => location.reload());
      return;
    }

    // 2. ¿Se cargó la librería de Supabase desde el CDN?
    if (!window.supabase || typeof window.supabase.createClient !== 'function') {
      showErrorScreen(
        'No se pudo cargar la librería de Supabase',
        'Revisa tu conexión a internet y recarga la página. Si el problema continúa, avisa a quien administra la página.'
      );
      const retryBtn = $('errorRetryBtn');
      if (retryBtn) retryBtn.addEventListener('click', () => location.reload());
      return;
    }

    try {
      sb = window.supabase.createClient(
        String(window.APP_CONFIG.SUPABASE_URL).trim(),
        String(window.APP_CONFIG.SUPABASE_ANON_KEY).trim()
      );
    } catch (err) {
      showErrorScreen(
        'La configuración de Supabase no es válida',
        'Revisa SUPABASE_URL y SUPABASE_ANON_KEY en app/config.js.'
      );
      const retryBtn = $('errorRetryBtn');
      if (retryBtn) retryBtn.addEventListener('click', () => location.reload());
      return;
    }

    // 3. Cargar configuración del estudio y servicios
    try {
      await loadCoreData();
    } catch (err) {
      showErrorScreen('No se pudo cargar la agenda', friendlyError(err, 'Revisa tu conexión a internet e intenta de nuevo.'));
      const retryBtn = $('errorRetryBtn');
      if (retryBtn) retryBtn.addEventListener('click', () => location.reload());
      return;
    }

    bindEvents();

    // 4. Restaurar la sesión de la administradora si existe
    try {
      const { data } = await sb.auth.getSession();
      const session = data && data.session;
      if (session) {
        const okAdmin = await verifyAdminSession();
        if (okAdmin) {
          state.session = session;
          state.isAdmin = true;
          state.adminEmail = (session.user && session.user.email) || '';
        } else {
          try { await sb.auth.signOut(); } catch (err) { /* ignorar */ }
        }
      }
    } catch (err) {
      // Sin sesión: la página pública funciona igual
    }

    state.ready = true;

    // 5. Mostrar la vista que corresponde
    if (location.hash === '#admin') {
      if (state.isAdmin && state.session) await enterAdminMode('citas');
      else enterLoginMode();
    } else {
      await enterPublicMode({ refresh: true });
    }

    showOnlyScreen('appShell');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
