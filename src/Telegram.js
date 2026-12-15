/**
 * =====================================================
 * CHICKUROLL SMART SALES SYSTEM
 * =====================================================
 * Module  : Telegram Bot API, Commands, Notifications & Polling
 * Version : 2.0.0
 * Phase   : M3 - Telegram Bot Engineering & Automation
 * =====================================================
 */

var TELEGRAM_MAX_MESSAGE_LEN_ = 3800;
var TELEGRAM_POLLING_HANDLER_ = 'pollTelegramUpdates';

/**
 * Sleep helper compatible with Apps Script Utilities.sleep and local tests.
 * @param {number} ms
 */
function telegramSleep_(ms) {
  if (typeof Utilities !== 'undefined' && typeof Utilities.sleep === 'function' && ms > 0) {
    Utilities.sleep(Math.min(ms, 5000));
  }
}

/**
 * Safe Telegram API request with bounded retry and error classification.
 * Never logs the bot token or full request URL.
 * @param {string} method
 * @param {Object=} payload
 * @param {Object=} options
 * @return {Object}
 */
function chickurollTelegramRequest_(method, payload, options) {
  var opts = options || {};
  var maxRetries = opts.maxRetries !== undefined ? opts.maxRetries : 2;
  var props = PropertiesService.getScriptProperties();
  var token = String(props.getProperty('TELEGRAM_BOT_TOKEN') || '').trim();

  if (!/^\d+:[A-Za-z0-9_-]+$/.test(token)) {
    throw new Error('Invalid Telegram token configuration.');
  }

  var url = 'https://api.telegram.org/bot' + token + '/' + method;
  var attempt = 0;

  while (true) {
    attempt++;
    var response;
    try {
      response = UrlFetchApp.fetch(url, {
        method: 'post',
        contentType: 'application/json',
        payload: JSON.stringify(payload || {}),
        muteHttpExceptions: true
      });
    } catch (networkErr) {
      if (attempt <= maxRetries) {
        telegramSleep_(300 * attempt);
        continue;
      }
      throw new Error('Telegram request failed: ' + method + '. Check OAuth and external connectivity.');
    }

    var status = response.getResponseCode();
    var result;
    try {
      result = JSON.parse(response.getContentText());
    } catch (parseErr) {
      if (status >= 500 && attempt <= maxRetries) {
        telegramSleep_(300 * attempt);
        continue;
      }
      throw new Error('Invalid Telegram API response.');
    }

    if (status === 200 && result.ok) {
      return result.result;
    }

    // Non-retryable auth or conflict errors
    if (status === 401 || status === 403 || status === 409) {
      var nonRetryErr = new Error('Telegram API error: HTTP ' + status);
      nonRetryErr.statusCode = status;
      throw nonRetryErr;
    }

    // Rate limit (HTTP 429) with retry_after
    if (status === 429 && attempt <= maxRetries) {
      var retryAfterSec = (result && result.parameters && result.parameters.retry_after)
        ? Number(result.parameters.retry_after)
        : 1;
      telegramSleep_(Math.min(retryAfterSec * 1000, 3000));
      continue;
    }

    // Server 5xx retry
    if (status >= 500 && attempt <= maxRetries) {
      telegramSleep_(300 * attempt);
      continue;
    }

    var apiErr = new Error('Telegram API error: HTTP ' + status);
    apiErr.statusCode = status;
    throw apiErr;
  }
}

/**
 * Telegram integration preflight (M0 compatibility preserved).
 * @return {Object}
 */
function testChickurollTelegram() {
  assertEditorOrOwner_();
  var start = Date.now();
  var props = PropertiesService.getScriptProperties();

  chickurollHeader_('CHICKUROLL TELEGRAM PREFLIGHT');

  var username = props.getProperty('TELEGRAM_BOT_USERNAME');
  var mode = props.getProperty('TELEGRAM_MODE');

  if (!username || mode !== 'polling') {
    throw new Error('Invalid Telegram configuration.');
  }

  var bot = chickurollTelegramRequest_('getMe');
  if (bot.username !== username) {
    throw new Error('Telegram bot identity mismatch.');
  }

  console.log('[PASS] Telegram API connected');
  console.log('[PASS] Bot identity verified');
  console.log('Bot name : ' + bot.first_name);
  console.log('Username : @' + bot.username);

  var webhook = chickurollTelegramRequest_('getWebhookInfo');
  if (webhook.url) {
    throw new Error('Webhook detected. Polling cannot proceed.');
  }
  console.log('[PASS] Polling mode available');

  var updates = chickurollTelegramRequest_('getUpdates', { timeout: 0 });
  var candidates = new Map();

  updates.forEach(function (update) {
    var msg = update.message;
    if (
      msg &&
      msg.from &&
      !msg.from.is_bot &&
      msg.chat.type === 'private' &&
      msg.text === '/start'
    ) {
      candidates.set(String(msg.from.id), {
        name: msg.from.first_name,
        chatId: msg.chat.id,
        userId: msg.from.id
      });
    }
  });

  if (candidates.size === 0) {
    console.log('[PENDING] Send /start to your bot.');
    return {
      success: false,
      connected: true,
      status: 'TELEGRAM_USER_DISCOVERY_PENDING'
    };
  }

  candidates.forEach(function (user) {
    console.log('----------------------------------------');
    console.log('Telegram admin candidate:');
    console.log('Name    : ' + user.name);
    console.log('Chat ID : ' + user.chatId);
    console.log('User ID : ' + user.userId);
  });

  console.log('[PASS] Telegram user discovery');
  console.log('Candidates : ' + candidates.size);
  console.log('Latency    : ' + (Date.now() - start) + ' ms');
  chickurollHeader_('STATUS: M0_TELEGRAM_API_CONNECTED');

  return {
    success: true,
    service: 'Telegram Bot API',
    username: bot.username,
    candidateCount: candidates.size
  };
}

/* =====================================================
 * AUTHORIZATION & COMMAND HANDLER
 * ===================================================== */

/**
 * Verify that an incoming Telegram message or callback is from the configured
 * private administrator chat and user ID. Never auto-promotes on /start.
 * @param {Object} chat
 * @param {Object} from
 * @return {boolean}
 */
function telegramIsAuthorizedAdmin_(chat, from) {
  if (!chat || !from || from.is_bot) {
    return false;
  }
  if (chat.type !== 'private') {
    return false;
  }
  var props = PropertiesService.getScriptProperties();
  var adminChatId = String(props.getProperty('TELEGRAM_ADMIN_CHAT_ID') || '').trim();
  var adminUserId = String(props.getProperty('TELEGRAM_ADMIN_USER_ID') || '').trim();
  if (!/^\d+$/.test(adminChatId) || !/^\d+$/.test(adminUserId)) {
    return false;
  }
  return String(chat.id) === adminChatId && String(from.id) === adminUserId;
}

function telegramFormatRp_(num) {
  return 'Rp' + (Number(num) || 0).toLocaleString('id-ID');
}

function telegramMenuKeyboard_() {
  return {
    inline_keyboard: [
      [
        { text: 'Dashboard', callback_data: '/dashboard' },
        { text: 'Omzet Hari Ini', callback_data: '/omzet' }
      ],
      [
        { text: 'Pesanan Aktif', callback_data: '/pesanan' },
        { text: 'Pending Bayar', callback_data: '/pending' }
      ],
      [
        { text: 'Stok Produk', callback_data: '/stok' },
        { text: 'Stok Menipis', callback_data: '/lowstock' }
      ],
      [
        { text: 'Terlaris', callback_data: '/terlaris' },
        { text: 'Status Sistem', callback_data: '/status' }
      ]
    ]
  };
}

/**
 * Execute a read-only Indonesian administrator command and return { text, reply_markup? }.
 * @param {string} rawCommand
 * @return {Object}
 */
function telegramHandleCommand_(rawCommand) {
  var cmd = String(rawCommand || '').trim().split(/\s+/)[0].toLowerCase();
  if (cmd.indexOf('@') !== -1) {
    cmd = cmd.split('@')[0];
  }

  if (cmd === '/start') {
    return {
      text: [
        'CHICKUROLL Smart Assistant siap membantu.',
        'Akses administrator terverifikasi.',
        'Gunakan /menu untuk membuka navigasi cepat atau /help untuk daftar perintah.'
      ].join('\n'),
      reply_markup: telegramMenuKeyboard_()
    };
  }

  if (cmd === '/menu') {
    return {
      text: 'Menu Administrator CHICKUROLL:',
      reply_markup: telegramMenuKeyboard_()
    };
  }

  if (cmd === '/help') {
    return {
      text: [
        'Daftar Perintah CHICKUROLL:',
        '/dashboard - Ringkasan bisnis',
        '/omzet - Omzet terverifikasi hari ini',
        '/penjualan - Laporan penjualan',
        '/pesanan - Pesanan aktif',
        '/pending - Pembayaran menunggu verifikasi',
        '/stok - Stok seluruh produk',
        '/lowstock - Produk dengan stok menipis',
        '/terlaris - Produk terlaris',
        '/status - Kesehatan sistem'
      ].join('\n')
    };
  }

  if (cmd === '/dashboard') {
    var a = salesGetAnalytics({});
    return {
      text: [
        'DASHBOARD CHICKUROLL (' + a.date + ')',
        'Total Pesanan: ' + a.totalOrders,
        'Menunggu Bayar: ' + a.pendingOrders,
        'Menunggu Verifikasi: ' + a.pendingPaymentCount,
        'Omzet Hari Ini: ' + telegramFormatRp_(a.todayVerifiedRevenue),
        'Total Omzet: ' + telegramFormatRp_(a.totalVerifiedRevenue),
        'Produk Stok Menipis: ' + a.lowStockProducts.length
      ].join('\n')
    };
  }

  if (cmd === '/omzet') {
    var omz = salesGetAnalytics({});
    return {
      text: [
        'LAPORAN OMZET (' + omz.date + ' WIB)',
        'Hari Ini: ' + telegramFormatRp_(omz.todayVerifiedRevenue),
        '7 Hari Terakhir: ' + telegramFormatRp_(omz.weeklyRevenue),
        'Bulan Ini: ' + telegramFormatRp_(omz.monthlyRevenue),
        'Total Terverifikasi: ' + telegramFormatRp_(omz.totalVerifiedRevenue)
      ].join('\n')
    };
  }

  if (cmd === '/penjualan') {
    var pen = salesGetAnalytics({});
    return {
      text: [
        'LAPORAN PENJUALAN',
        'Pesanan Lunas: ' + pen.paidOrders,
        'Pesanan Selesai: ' + pen.completedOrders,
        'Pesanan Batal/Expired: ' + pen.cancelledOrders,
        'Total Item Terjual: ' + pen.totalProductsSold,
        'Rata-rata Order: ' + telegramFormatRp_(pen.averageOrderValue)
      ].join('\n')
    };
  }

  if (cmd === '/pesanan') {
    var active = dbFindWhere_('Orders', function (o) {
      return ['PENDING_PAYMENT', 'CONFIRMED', 'PROCESSING', 'READY'].indexOf(o.order_status) !== -1;
    });
    if (active.length === 0) {
      return { text: 'Tidak ada pesanan aktif saat ini.' };
    }
    var lines = ['PESANAN AKTIF (' + active.length + '):'];
    active.slice(0, 15).forEach(function (o) {
      lines.push('- ' + o.order_number + ' | ' + telegramFormatRp_(o.total) + ' | ' + o.order_status);
    });
    return { text: lines.join('\n').slice(0, TELEGRAM_MAX_MESSAGE_LEN_) };
  }

  if (cmd === '/pending') {
    var pend = salesListPendingPayments();
    if (pend.length === 0) {
      return { text: 'Tidak ada pembayaran yang menunggu verifikasi.' };
    }
    var pLines = ['MENUNGGU VERIFIKASI (' + pend.length + '):'];
    pend.slice(0, 15).forEach(function (p) {
      pLines.push('- ' + p.order_number + ' | ' + telegramFormatRp_(p.amount) + ' | Ref: ' + (p.payment_reference || '-'));
    });
    pLines.push('Verifikasi dilakukan melalui Admin Dashboard.');
    return { text: pLines.join('\n').slice(0, TELEGRAM_MAX_MESSAGE_LEN_) };
  }

  if (cmd === '/stok') {
    var prods = salesGetAllProducts({});
    if (prods.length === 0) {
      return { text: 'Belum ada data produk.' };
    }
    var sLines = ['STOK PRODUK (' + prods.length + '):'];
    prods.slice(0, 25).forEach(function (p) {
      sLines.push('- ' + p.name + ' (' + p.sku + '): ' + p.stock + (p.is_active ? '' : ' [Nonaktif]'));
    });
    return { text: sLines.join('\n').slice(0, TELEGRAM_MAX_MESSAGE_LEN_) };
  }

  if (cmd === '/lowstock') {
    var low = salesGetLowStockProducts();
    if (low.length === 0) {
      return { text: 'Semua produk aktif memiliki stok aman.' };
    }
    var lLines = ['PERINGATAN STOK MENIPIS (' + low.length + '):'];
    low.forEach(function (p) {
      lLines.push('- ' + p.name + ' (' + p.sku + '): sisa ' + p.stock);
    });
    return { text: lLines.join('\n').slice(0, TELEGRAM_MAX_MESSAGE_LEN_) };
  }

  if (cmd === '/terlaris') {
    var top = salesGetAnalytics({}).bestSellingProducts || [];
    if (top.length === 0) {
      return { text: 'Belum ada data penjualan terverifikasi.' };
    }
    var tLines = ['PRODUK TERLARIS:'];
    top.forEach(function (item, idx) {
      tLines.push((idx + 1) + '. ' + item.product_name + ' - ' + item.quantity_sold + ' pcs');
    });
    return { text: tLines.join('\n') };
  }

  if (cmd === '/status') {
    var health = getDatabaseHealth_();
    var rec = salesGetSystemReconciliation();
    return {
      text: [
        'STATUS SISTEM CHICKUROLL',
        'Database: ' + (health.connected ? 'Terhubung' : 'Error'),
        'Schema Valid: ' + (health.schemaValid ? 'Ya' : 'Tidak'),
        'Timezone: ' + health.timezone,
        'Rekonsiliasi Data: ' + (rec.healthy ? 'Sehat' : rec.issueCount + ' temuan')
      ].join('\n')
    };
  }

  return {
    text: 'Perintah tidak dikenali. Ketik /help atau /menu untuk melihat daftar perintah.'
  };
}

/* =====================================================
 * AUTOMATED NOTIFICATIONS & DEDUPLICATION
 * ===================================================== */

/**
 * Format an event notification message in Indonesian.
 * Never includes sensitive customer PII beyond minimal order reference.
 * @param {string} eventType
 * @param {Object} data
 * @return {string}
 */
function telegramFormatEventMessage_(eventType, data) {
  var d = data || {};
  switch (eventType) {
    case 'ORDER_CREATED':
      return [
        'CHICKUROLL SMART SALES',
        'Pesanan Baru: ' + (d.order_number || d.order_id || ''),
        'Total: ' + telegramFormatRp_(d.total || 0),
        'Status: Menunggu pembayaran',
        'Silakan pantau melalui Admin Dashboard.'
      ].join('\n');
    case 'PAYMENT_SUBMITTED':
      return [
        'CHICKUROLL - Konfirmasi Pembayaran',
        'Nomor: ' + (d.order_number || d.order_id || ''),
        'Nominal: ' + telegramFormatRp_(d.amount || 0),
        'Ref: ' + (d.payment_reference || '-'),
        'Silakan verifikasi mutasi di Admin Dashboard.'
      ].join('\n');
    case 'PAYMENT_VERIFIED':
      return [
        'CHICKUROLL - Pembayaran Terverifikasi',
        'Nomor: ' + (d.order_number || d.order_id || ''),
        'Nominal: ' + telegramFormatRp_(d.amount || 0),
        'Diverifikasi oleh: ' + (d.verified_by || 'admin')
      ].join('\n');
    case 'PAYMENT_REJECTED':
      return [
        'CHICKUROLL - Pembayaran Ditolak',
        'Nomor: ' + (d.order_number || d.order_id || ''),
        'Catatan: ' + (d.note || '-')
      ].join('\n');
    case 'ORDER_PROCESSING':
    case 'ORDER_READY':
    case 'ORDER_COMPLETED':
    case 'ORDER_CANCELLED':
    case 'ORDER_STATUS_CHANGED':
      return [
        'CHICKUROLL - Update Status Pesanan',
        'Nomor: ' + (d.order_number || d.order_id || ''),
        'Status: ' + (d.order_status || eventType)
      ].join('\n');
    case 'LOW_STOCK':
      return [
        'CHICKUROLL - Peringatan Stok Menipis',
        'Produk: ' + (d.name || d.product_id || ''),
        'Sisa Stok: ' + (d.stock !== undefined ? d.stock : '')
      ].join('\n');
    case 'SYSTEM_TEST':
      return 'CHICKUROLL - Uji Notifikasi Telegram: ' + (d.message || 'OK');
    default:
      return 'CHICKUROLL Notifikasi: ' + String(eventType || 'EVENT');
  }
}

function telegramIsDuplicateNotification_(dedupKey) {
  if (!dedupKey) return false;
  var props = PropertiesService.getScriptProperties();
  var raw = String(props.getProperty('TELEGRAM_SENT_EVENTS_JSON') || '[]');
  try {
    var list = JSON.parse(raw);
    return Array.isArray(list) && list.indexOf(dedupKey) !== -1;
  } catch (e) {
    return false;
  }
}

function telegramRecordNotification_(dedupKey) {
  if (!dedupKey) return;
  var props = PropertiesService.getScriptProperties();
  var raw = String(props.getProperty('TELEGRAM_SENT_EVENTS_JSON') || '[]');
  var list = [];
  try {
    var parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) list = parsed;
  } catch (ignore) {}
  list.push(dedupKey);
  if (list.length > 100) {
    list = list.slice(-100);
  }
  props.setProperty('TELEGRAM_SENT_EVENTS_JSON', JSON.stringify(list));
}

/**
 * Send a notification to the configured administrator chat if enabled.
 * Never throws or rolls back primary transactions on Telegram failure.
 * @param {string} eventType
 * @param {Object} data
 * @param {Object=} options
 * @return {Object}
 */
function telegramNotifyEvent_(eventType, data, options) {
  var opts = options || {};
  var props = PropertiesService.getScriptProperties();
  var enabled = String(props.getProperty('TELEGRAM_ENABLED') || 'false').toLowerCase() === 'true';

  if (!enabled && !opts.forceTest) {
    return { sent: false, skipped: true, reason: 'TELEGRAM_ENABLED is false' };
  }

  var chatId = String(props.getProperty('TELEGRAM_ADMIN_CHAT_ID') || '').trim();
  if (!/^\d+$/.test(chatId)) {
    return { sent: false, skipped: true, reason: 'Invalid TELEGRAM_ADMIN_CHAT_ID' };
  }

  var refId = (data && (data.order_id || data.product_id)) ? String(data.order_id || data.product_id) : '';
  var dedupKey = (!opts.forceTest && refId) ? (eventType + ':' + refId) : '';
  if (dedupKey && telegramIsDuplicateNotification_(dedupKey)) {
    return { sent: false, skipped: true, reason: 'Duplicate notification suppressed' };
  }

  try {
    var text = telegramFormatEventMessage_(eventType, data).slice(0, TELEGRAM_MAX_MESSAGE_LEN_);
    var res = chickurollTelegramRequest_('sendMessage', {
      chat_id: chatId,
      text: text
    });
    if (dedupKey) {
      telegramRecordNotification_(dedupKey);
    }
    return { sent: true, messageId: res.message_id };
  } catch (err) {
    dbLog_('WARN', 'Telegram', 'NOTIFY_FAILED', refId, err.message);
    return { sent: false, skipped: false, error: err.message };
  }
}

/* =====================================================
 * SCHEDULED POLLING & TRIGGER MANAGEMENT
 * ===================================================== */

/**
 * Time-driven polling handler. Protected by LockService to prevent overlap.
 * Remains inactive unless TELEGRAM_ENABLED === 'true' and TELEGRAM_MODE === 'polling'.
 * @return {Object}
 */
function pollTelegramUpdates() {
  assertEditorOrOwner_();
  var props = PropertiesService.getScriptProperties();
  var enabled = String(props.getProperty('TELEGRAM_ENABLED') || 'false').toLowerCase() === 'true';
  var mode = String(props.getProperty('TELEGRAM_MODE') || '').trim().toLowerCase();

  if (!enabled || mode !== 'polling') {
    return { processed: 0, skipped: true, reason: 'Polling disabled' };
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) {
    return { processed: 0, skipped: true, reason: 'Polling lock busy' };
  }

  var processedCount = 0;
  try {
    var offset = parseInt(props.getProperty('TELEGRAM_UPDATE_OFFSET') || '0', 10) || 0;
    var updates = chickurollTelegramRequest_('getUpdates', {
      offset: offset,
      timeout: 0,
      limit: 20
    });

    var maxUpdateId = offset - 1;
    var seenIds = {};

    for (var i = 0; i < updates.length; i++) {
      var upd = updates[i];
      if (!upd || typeof upd.update_id !== 'number') continue;
      if (upd.update_id > maxUpdateId) maxUpdateId = upd.update_id;
      if (seenIds[upd.update_id]) continue;
      seenIds[upd.update_id] = true;

      if (upd.callback_query) {
        var cb = upd.callback_query;
        var cbMsg = cb.message || {};
        if (telegramIsAuthorizedAdmin_(cbMsg.chat, cb.from)) {
          var cbReply = telegramHandleCommand_(cb.data);
          chickurollTelegramRequest_('answerCallbackQuery', { callback_query_id: cb.id });
          chickurollTelegramRequest_('sendMessage', Object.assign({
            chat_id: String(cbMsg.chat.id)
          }, cbReply));
          processedCount++;
        } else {
          chickurollTelegramRequest_('answerCallbackQuery', {
            callback_query_id: cb.id,
            text: 'Akses ditolak.'
          });
        }
        continue;
      }

      if (upd.message && upd.message.text) {
        var msg = upd.message;
        if (!telegramIsAuthorizedAdmin_(msg.chat, msg.from)) {
          if (msg.chat && msg.chat.type === 'private') {
            chickurollTelegramRequest_('sendMessage', {
              chat_id: String(msg.chat.id),
              text: 'Maaf, Anda tidak memiliki otorisasi administrator CHICKUROLL.'
            });
          }
          continue;
        }
        var reply = telegramHandleCommand_(msg.text);
        chickurollTelegramRequest_('sendMessage', Object.assign({
          chat_id: String(msg.chat.id)
        }, reply));
        processedCount++;
      }
    }

    if (maxUpdateId >= offset) {
      props.setProperty('TELEGRAM_UPDATE_OFFSET', String(maxUpdateId + 1));
    }
  } finally {
    lock.releaseLock();
  }

  return { processed: processedCount, skipped: false };
}

/**
 * Idempotently install a 1-minute time-driven trigger for pollTelegramUpdates.
 * Does not create duplicates and never deletes unrelated triggers.
 * @return {Object}
 */
function telegramInstallPollingTrigger() {
  assertEditorOrOwner_();
  return telegramInstallPollingTrigger_();
}

function telegramInstallPollingTrigger_() {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === TELEGRAM_POLLING_HANDLER_) {
      return { installed: true, alreadyExisted: true };
    }
  }
  ScriptApp.newTrigger(TELEGRAM_POLLING_HANDLER_)
    .timeBased()
    .everyMinutes(1)
    .create();
  dbLog_('INFO', 'Telegram', 'TRIGGER_INSTALLED', TELEGRAM_POLLING_HANDLER_, '1-minute polling trigger installed');
  return { installed: true, alreadyExisted: false };
}

/**
 * Remove only the pollTelegramUpdates trigger without touching unrelated triggers.
 * @return {Object}
 */
function telegramRemovePollingTrigger() {
  assertEditorOrOwner_();
  return telegramRemovePollingTrigger_();
}

function telegramRemovePollingTrigger_() {
  var triggers = ScriptApp.getProjectTriggers();
  var removed = 0;
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === TELEGRAM_POLLING_HANDLER_) {
      ScriptApp.deleteTrigger(triggers[i]);
      removed++;
    }
  }
  if (removed > 0) {
    dbLog_('INFO', 'Telegram', 'TRIGGER_REMOVED', TELEGRAM_POLLING_HANDLER_, 'Removed ' + removed + ' trigger(s)');
  }
  return { removed: removed };
}

/**
 * Return Telegram bot, polling, and trigger health status.
 * @return {Object}
 */
function telegramGetHealth() {
  assertEditorOrOwner_();
  return telegramGetHealth_();
}

function telegramGetHealth_() {
  var props = PropertiesService.getScriptProperties();
  var expectedUsername = String(props.getProperty('TELEGRAM_BOT_USERNAME') || '').trim();
  var enabled = String(props.getProperty('TELEGRAM_ENABLED') || 'false').toLowerCase() === 'true';
  var mode = String(props.getProperty('TELEGRAM_MODE') || '').trim();
  var adminChatId = String(props.getProperty('TELEGRAM_ADMIN_CHAT_ID') || '').trim();
  var adminUserId = String(props.getProperty('TELEGRAM_ADMIN_USER_ID') || '').trim();

  var botConnected = false;
  var botUsername = '';
  try {
    var me = chickurollTelegramRequest_('getMe', {}, { maxRetries: 0 });
    botUsername = me.username || '';
    botConnected = Boolean(botUsername && (!expectedUsername || botUsername === expectedUsername));
  } catch (ignore) {
    botConnected = false;
  }

  var triggerInstalled = false;
  try {
    var triggers = ScriptApp.getProjectTriggers();
    for (var i = 0; i < triggers.length; i++) {
      if (triggers[i].getHandlerFunction() === TELEGRAM_POLLING_HANDLER_) {
        triggerInstalled = true;
        break;
      }
    }
  } catch (ignore) {}

  return {
    botConnected: botConnected,
    botUsername: botUsername,
    telegramEnabled: enabled,
    pollingMode: mode,
    triggerInstalled: triggerInstalled,
    lastOffset: parseInt(props.getProperty('TELEGRAM_UPDATE_OFFSET') || '0', 10) || 0,
    adminConfigured: /^\d+$/.test(adminChatId) && /^\d+$/.test(adminUserId)
  };
}
