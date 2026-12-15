'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright-core');

const ROOT = path.resolve(__dirname, '..');
const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const AFTER_DIR = path.join(ROOT, 'reports', 'screenshots', 'after');

function fileUrl(relPath) {
  return 'file:///' + path.join(ROOT, relPath).replace(/\\/g, '/');
}

function createBrowserMockGas(mode = 'ok') {
  return function initMock(cfg) {
    const state = {
      failCatalogOnce: cfg.mode === 'failCatalogOnce',
      orders: [
        { order_id: 'ORD_1', order_number: 'CR-20261215-0001', customer_name: 'Pelanggan Uji', customer_phone: '08123456789', order_type: 'PICKUP', total: 27000, order_status: 'PENDING_PAYMENT', payment_status: 'PENDING_VERIFICATION' }
      ],
      pendingPayments: [
        { payment_id: 'PAY_1', order_id: 'ORD_1', order_number: 'CR-20261215-0001', customer_name: 'Pelanggan Uji', amount: 27000, payment_reference: 'REF-001' }
      ],
      products: [
        { product_id: 'DEMO_PRD_001', sku: 'DEMO-CK001', name: 'Chickuroll Original', description: '[DEMO] Menu simulasi', category: 'Chicken Roll', price: 12000, stock: 50, image_url: '', is_active: true },
        { product_id: 'DEMO_PRD_002', sku: 'DEMO-CK002', name: 'Chickuroll Spicy', description: '[DEMO] Menu pedas', category: 'Chicken Roll', price: 15000, stock: 40, image_url: '', is_active: true }
      ]
    };

    function respond(cb, errCb, payload) {
      setTimeout(() => {
        if (payload && payload.__transportError) {
          if (errCb) errCb(new Error(payload.__transportError));
        } else if (cb) {
          cb(payload);
        }
      }, 15);
    }

    window.google = {
      script: {
        run: {
          withSuccessHandler(cb) { this._ok = cb; return this; },
          withFailureHandler(errCb) { this._err = errCb; return this; },
          getPublicConfig() {
            respond(this._ok, this._err, {
              success: true,
              data: {
                appName: 'CHICKUROLL_SMART_SALES',
                storeName: 'CHICKUROLL',
                storeIsOpen: true,
                environment: 'development',
                timezone: 'Asia/Jakarta',
                qrisConfigured: false,
                checkoutEnabled: true
              }
            });
          },
          getPublicCatalog() {
            if (state.failCatalogOnce) {
              state.failCatalogOnce = false;
              respond(this._ok, this._err, { __transportError: 'Simulated network failure' });
              return;
            }
            respond(this._ok, this._err, { success: true, data: state.products });
          },
          submitOrder(payload) {
            respond(this._ok, this._err, {
              success: true,
              data: {
                order: {
                  order_id: 'ORD_NEW',
                  order_number: 'CR-20261215-9999',
                  lookup_token: 'tok_9999',
                  total: 24000,
                  order_status: 'PENDING_PAYMENT',
                  payment_status: 'UNPAID'
                }
              }
            });
          },
          submitPaymentConfirmation(payload) {
            respond(this._ok, this._err, {
              success: true,
              data: { order_status: 'PENDING_PAYMENT', payment_status: 'PENDING_VERIFICATION', payment_reference: payload.payment_reference }
            });
          },
          adminLogin(creds) {
            if (creds.username === 'admin' && creds.password === 'ValidPass123') {
              respond(this._ok, this._err, {
                success: true,
                data: { authenticated: true, username: 'admin', role: 'SUPER_ADMIN', passwordChangeRequired: false, sessionToken: 'sess_mock_123' }
              });
            } else {
              respond(this._ok, this._err, { success: false, error: { code: 'FORBIDDEN', message: 'Invalid credentials' } });
            }
          },
          adminLogout() { respond(this._ok, this._err, { success: true, data: { loggedOut: true } }); },
          adminGetSalesAnalytics() {
            respond(this._ok, this._err, {
              success: true,
              data: {
                totalOrders: 1, paidOrders: 0, pendingPaymentCount: 1,
                todayVerifiedRevenue: 0, weeklyRevenue: 0, totalVerifiedRevenue: 0,
                averageOrderValue: 0, totalProductsSold: 0,
                bestSellingProducts: [], lowStockProducts: [], demoOrdersCount: 1, includeDemo: false
              }
            });
          },
          adminListPendingPayments() { respond(this._ok, this._err, { success: true, data: state.pendingPayments }); },
          adminListOrders() { respond(this._ok, this._err, { success: true, data: { items: state.orders } }); },
          adminListProducts() { respond(this._ok, this._err, { success: true, data: state.products }); },
          adminGetQrisConfig() { respond(this._ok, this._err, { success: true, data: { qrisEnabled: false, qrisImageUrl: '', version: 0 } }); },
          adminGetTelegramHealth() { respond(this._ok, this._err, { success: true, data: { botConnected: true, botUsername: 'ChickurollRaditBot', telegramEnabled: false, triggerInstalled: false, lastOffset: 0 } }); },
          adminGetSystemReconciliation() { respond(this._ok, this._err, { success: true, data: { healthy: true, issueCount: 0, issues: [], checkedAt: new Date().toISOString() } }); },
          adminGetStoreConfig() { respond(this._ok, this._err, { success: true, data: { storeName: 'CHICKUROLL', storeIsOpen: true, orderExpirationMinutes: 30, lowStockThreshold: 5 } }); },
          adminGetDemoCounts() { respond(this._ok, this._err, { success: true, data: { products: 2, orders: 1, payments: 1 } }); },
          adminVerifyPayment() {
            state.pendingPayments = [];
            state.orders[0].order_status = 'CONFIRMED';
            state.orders[0].payment_status = 'PAID';
            respond(this._ok, this._err, { success: true, data: { verified: true } });
          },
          adminGetNewOrderEvents() { respond(this._ok, this._err, { success: true, data: { serverTime: new Date().toISOString(), events: [] } }); }
        }
      }
    };
  };
}

test('M7 Browser E2E: Responsive viewports, Storefront, Roru, Failure Recovery, Admin & Screenshots', async () => {
  fs.mkdirSync(AFTER_DIR, { recursive: true });
  const browser = await chromium.launch({ executablePath: CHROME_PATH, headless: true });
  const consoleErrors = [];

  try {
    // 1. Responsive check across all 10 viewports on Index.html
    const viewports = [320, 360, 390, 430, 768, 1024, 1280, 1366, 1440, 1920];
    for (const w of viewports) {
      const page = await browser.newPage({ viewport: { width: w, height: 800 } });
      page.on('pageerror', (err) => consoleErrors.push(`Index@${w}: ${err.message}`));
      await page.addInitScript(createBrowserMockGas(), { mode: 'ok' });
      await page.goto(fileUrl('src/Index.html'));
      await page.waitForSelector('.product-card');
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
      assert.equal(overflow, false, `Horizontal overflow detected on Index.html at ${w}px`);
      await page.close();
    }

    // 2. Storefront E2E + Failure Injection + Screenshots
    const idxPage = await browser.newPage({ viewport: { width: 1366, height: 768 } });
    idxPage.on('pageerror', (err) => consoleErrors.push(`IndexE2E: ${err.message}`));
    await idxPage.addInitScript(createBrowserMockGas(), { mode: 'failCatalogOnce' });
    await idxPage.goto(fileUrl('src/Index.html'));

    // First load fails -> Error state with Retry button appears
    await idxPage.waitForSelector('#catalog-error button');
    await idxPage.click('#catalog-error button');
    await idxPage.waitForSelector('.product-card');

    // Desktop after screenshot
    await idxPage.screenshot({ path: path.join(AFTER_DIR, 'index-desktop.png'), fullPage: true });

    // Add to cart & open drawer
    await idxPage.click('.product-card button.btn-primary');
    assert.equal(await idxPage.textContent('#header-cart-count'), '1');
    await idxPage.click('#open-cart-btn');
    await idxPage.waitForSelector('#cart-drawer.open');
    await idxPage.screenshot({ path: path.join(AFTER_DIR, 'index-cart-drawer.png') });
    await idxPage.keyboard.press('Escape');

    // Inline validation on empty checkout -> error visible
    await idxPage.click('#checkout-btn');
    assert.equal(await idxPage.isVisible('#err-cust-name'), true);

    // Valid checkout -> order created + QRIS panel visible
    await idxPage.fill('#cust-name', 'Budi Santoso');
    await idxPage.fill('#cust-phone', '+628123456789');
    await idxPage.click('#checkout-btn');
    await idxPage.waitForSelector('#active-order-panel h4');
    const ordText = await idxPage.textContent('#active-order-panel h4');
    assert.ok(ordText.includes('CR-20261215-9999'));

    // Roru assistant test
    await idxPage.click('#roru-toggle');
    await idxPage.waitForSelector('#roru-panel.open');
    await idxPage.click('.roru-chip[data-q="menu"]');
    await idxPage.waitForTimeout(200);
    const roruText = await idxPage.textContent('#roru-messages');
    assert.ok(roruText.includes('Chickuroll Original'));
    await idxPage.screenshot({ path: path.join(AFTER_DIR, 'index-roru.png') });
    await idxPage.close();

    // Mobile Index screenshot (390x844)
    const mobIdx = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await mobIdx.addInitScript(createBrowserMockGas(), { mode: 'ok' });
    await mobIdx.goto(fileUrl('src/Index.html'));
    await mobIdx.waitForSelector('.product-card');
    await mobIdx.screenshot({ path: path.join(AFTER_DIR, 'index-mobile.png'), fullPage: true });
    await mobIdx.close();

    // 3. Admin E2E + Responsive + Screenshots
    const admPage = await browser.newPage({ viewport: { width: 1366, height: 768 } });
    admPage.on('pageerror', (err) => consoleErrors.push(`AdminE2E: ${err.message}`));
    await admPage.addInitScript(createBrowserMockGas(), { mode: 'ok' });
    await admPage.goto(fileUrl('src/Admin.html'));
    await admPage.screenshot({ path: path.join(AFTER_DIR, 'admin-login-desktop.png'), fullPage: true });

    // Wrong password -> alert visible
    await admPage.fill('#admin-token-input', 'WrongPass');
    await admPage.click('#login-btn');
    await admPage.waitForSelector('#login-alert.visible');

    // Valid login -> dashboard loads
    await admPage.fill('#admin-token-input', 'ValidPass123');
    await admPage.click('#login-btn');
    await admPage.waitForSelector('#dashboard-shell.active');
    await admPage.waitForSelector('.kpi-card');
    await admPage.screenshot({ path: path.join(AFTER_DIR, 'admin-dashboard-desktop.png'), fullPage: true });

    // Switch to Orders & Payments tab and verify payment via modal
    await admPage.click('.nav-item[data-tab="tab-orders"]');
    await admPage.waitForSelector('#pending-payments-body button.btn-success');
    await admPage.click('#pending-payments-body button.btn-success');
    await admPage.waitForSelector('#modal-wrap.open');
    await admPage.click('#modal-footer button.btn-success');
    await admPage.waitForTimeout(100);

    // Switch to System tab & test voice banner
    await admPage.click('.nav-item[data-tab="tab-system"]');
    await admPage.click('#voice-test-btn');
    assert.equal(await admPage.isVisible('#voice-fallback-banner'), true);

    // Logout returns to login screen
    await admPage.click('#logout-btn');
    await admPage.waitForSelector('#auth-gate');
    await admPage.close();

    // Mobile Admin screenshot (390x844)
    const mobAdm = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await mobAdm.addInitScript(createBrowserMockGas(), { mode: 'ok' });
    await mobAdm.goto(fileUrl('src/Admin.html'));
    await mobAdm.fill('#admin-token-input', 'ValidPass123');
    await mobAdm.click('#login-btn');
    await mobAdm.waitForSelector('#dashboard-shell.active');
    const admOverflow = await mobAdm.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    assert.equal(admOverflow, false, 'Horizontal overflow detected on Admin.html at 390px');
    await mobAdm.screenshot({ path: path.join(AFTER_DIR, 'admin-dashboard-mobile.png'), fullPage: true });
    await mobAdm.close();

    assert.equal(consoleErrors.length, 0, 'Uncaught page errors: ' + consoleErrors.join('; '));
  } finally {
    await browser.close();
  }
});
