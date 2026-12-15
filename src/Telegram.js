/**
 * =====================================================
 * CHICKUROLL SMART SALES SYSTEM
 * =====================================================
 * Module  : Telegram Bot API Client & Notifications
 * Version : 1.0.0
 * Phase   : M1/M2 - Infrastructure & Notification Boundary
 * =====================================================
 */

/**
 * Safe Telegram API request. Never logs the token or request URL.
 * @param {string} method
 * @param {Object=} payload
 * @return {Object}
 */
function chickurollTelegramRequest_(method, payload) {
  var props = PropertiesService.getScriptProperties();
  var token = String(props.getProperty('TELEGRAM_BOT_TOKEN') || '').trim();

  if (!/^\d+:[A-Za-z0-9_-]+$/.test(token)) {
    throw new Error('Invalid Telegram token configuration.');
  }

  var response;
  try {
    response = UrlFetchApp.fetch(
      'https://api.telegram.org/bot' + token + '/' + method,
      {
        method: 'post',
        contentType: 'application/json',
        payload: JSON.stringify(payload || {}),
        muteHttpExceptions: true
      }
    );
  } catch (error) {
    throw new Error(
      'Telegram request failed: ' + method + '. Check OAuth and external connectivity.'
    );
  }

  var status = response.getResponseCode();
  var result;
  try {
    result = JSON.parse(response.getContentText());
  } catch (error) {
    throw new Error('Invalid Telegram API response.');
  }

  if (status !== 200 || !result.ok) {
    throw new Error('Telegram API error: HTTP ' + status);
  }

  return result.result;
}

/**
 * Telegram integration preflight (M0 compatibility preserved).
 * Does not enable polling triggers or grant administrator access.
 * @return {Object}
 */
function testChickurollTelegram() {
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

/**
 * Format an event notification message for the administrator.
 * @param {string} eventType
 * @param {Object} data
 * @return {string}
 */
function telegramFormatEventMessage_(eventType, data) {
  var d = data || {};
  switch (eventType) {
    case 'ORDER_CREATED':
      return [
        'CHICKUROLL - New Order',
        'Order: ' + (d.order_number || ''),
        'Total: Rp ' + (d.total || 0),
        'Status: ' + (d.order_status || 'PENDING_PAYMENT')
      ].join('\n');
    case 'PAYMENT_VERIFIED':
      return [
        'CHICKUROLL - Payment Verified',
        'Order: ' + (d.order_number || d.order_id || ''),
        'Amount: Rp ' + (d.amount || 0),
        'Verified By: ' + (d.verified_by || 'admin')
      ].join('\n');
    case 'ORDER_STATUS_CHANGED':
      return [
        'CHICKUROLL - Order Status Updated',
        'Order: ' + (d.order_number || d.order_id || ''),
        'Status: ' + (d.order_status || '')
      ].join('\n');
    case 'LOW_STOCK':
      return [
        'CHICKUROLL - Low Stock Alert',
        'Product: ' + (d.name || d.product_id || ''),
        'Remaining Stock: ' + (d.stock !== undefined ? d.stock : '')
      ].join('\n');
    default:
      return 'CHICKUROLL Notification: ' + String(eventType || 'EVENT');
  }
}

/**
 * Send a notification to the configured administrator chat if enabled.
 * Respects TELEGRAM_ENABLED=false boundary during development unless forceTest is true.
 * Never call inside a LockService critical section.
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
    return {
      sent: false,
      skipped: true,
      reason: 'TELEGRAM_ENABLED is false'
    };
  }

  var chatId = String(props.getProperty('TELEGRAM_ADMIN_CHAT_ID') || '').trim();
  if (!/^\d+$/.test(chatId)) {
    return {
      sent: false,
      skipped: true,
      reason: 'Invalid TELEGRAM_ADMIN_CHAT_ID'
    };
  }

  var text = telegramFormatEventMessage_(eventType, data);
  var res = chickurollTelegramRequest_('sendMessage', {
    chat_id: chatId,
    text: text
  });

  return {
    sent: true,
    messageId: res.message_id
  };
}
