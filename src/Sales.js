/**
 * =====================================================
 * CHICKUROLL SMART SALES SYSTEM
 * =====================================================
 * Module  : Sales Engine, Inventory, Orders & QRIS
 * Version : 1.0.0
 * Phase   : M2 - Sales Engine & Payment Integration
 * =====================================================
 */

var SALES_MAX_CART_ITEMS_ = 20;
var SALES_MAX_ITEM_QTY_ = 50;
var SALES_LOW_STOCK_THRESHOLD_ = 5;

var ORDER_STATUSES_ = {
  PENDING_PAYMENT: 'PENDING_PAYMENT',
  CONFIRMED: 'CONFIRMED',
  PROCESSING: 'PROCESSING',
  READY: 'READY',
  COMPLETED: 'COMPLETED',
  CANCELLED: 'CANCELLED',
  EXPIRED: 'EXPIRED'
};

var PAYMENT_STATUSES_ = {
  UNPAID: 'UNPAID',
  PENDING_VERIFICATION: 'PENDING_VERIFICATION',
  PAID: 'PAID',
  REJECTED: 'REJECTED'
};

var ORDER_TRANSITIONS_ = {
  PENDING_PAYMENT: ['CONFIRMED', 'CANCELLED', 'EXPIRED'],
  CONFIRMED: ['PROCESSING', 'CANCELLED'],
  PROCESSING: ['READY'],
  READY: ['COMPLETED'],
  COMPLETED: [],
  CANCELLED: [],
  EXPIRED: []
};

/**
 * Custom domain error for structured API error responses.
 * @param {string} code
 * @param {string} message
 */
function SalesError_(code, message) {
  var err = new Error(message);
  err.code = code;
  err.isSalesError = true;
  return err;
}

/**
 * Validate integer >= min.
 * @param {*} value
 * @param {string} fieldName
 * @param {number} min
 * @param {number=} max
 * @return {number}
 */
function salesRequireInt_(value, fieldName, min, max) {
  if (typeof value !== 'number' || !Number.isInteger(value) || isNaN(value)) {
    throw SalesError_('VALIDATION_ERROR', fieldName + ' must be an integer.');
  }
  if (value < min) {
    throw SalesError_('VALIDATION_ERROR', fieldName + ' must be at least ' + min + '.');
  }
  if (max !== undefined && value > max) {
    throw SalesError_('VALIDATION_ERROR', fieldName + ' must not exceed ' + max + '.');
  }
  return value;
}

/**
 * Validate optional image URL (empty or http/https only).
 * @param {*} url
 * @return {string}
 */
function salesValidateImageUrl_(url) {
  var s = String(url || '').trim();
  if (!s) {
    return '';
  }
  if (/^asset:\/\/product\/[A-Za-z0-9_-]{4,120}$/.test(s)) {
    return s;
  }
  if (!/^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(s)) {
    throw SalesError_('VALIDATION_ERROR', 'Invalid image_url format.');
  }
  return s;
}

/**
 * Normalize boolean-like sheet values.
 * @param {*} val
 * @return {boolean}
 */
function salesToBool_(val) {
  if (typeof val === 'boolean') return val;
  var s = String(val || '').trim().toLowerCase();
  return s === 'true' || s === '1' || s === 'yes';
}

/* =====================================================
 * PRODUCT MANAGEMENT
 * ===================================================== */

/**
 * Get active products for public storefront with optional search and category filter.
 * @param {Object=} params
 * @return {Object[]}
 */
function salesGetActiveProducts(params) {
  var opts = params || {};
  var search = String(opts.search || '').trim().toLowerCase();
  var category = String(opts.category || '').trim().toLowerCase();

  var products = dbReadAll_('Products');
  var result = [];

  for (var i = 0; i < products.length; i++) {
    var p = products[i];
    if (!salesToBool_(p.is_active)) {
      continue;
    }
    if (category && String(p.category || '').toLowerCase() !== category) {
      continue;
    }
    if (search) {
      var hay = (
        String(p.name || '') + ' ' +
        String(p.description || '') + ' ' +
        String(p.sku || '')
      ).toLowerCase();
      if (hay.indexOf(search) === -1) {
        continue;
      }
    }
    result.push({
      product_id: p.product_id,
      sku: p.sku,
      name: p.name,
      description: p.description,
      category: p.category,
      price: Number(p.price) || 0,
      stock: Number(p.stock) || 0,
      image_url: p.image_url || '',
      is_active: true
    });
  }
  return result;
}

/**
 * List all products (including inactive) for administrator.
 * @param {Object=} params
 * @return {Object[]}
 */
function salesGetAllProducts(params) {
  var opts = params || {};
  var search = String(opts.search || '').trim().toLowerCase();
  var products = dbReadAll_('Products');
  var result = [];

  for (var i = 0; i < products.length; i++) {
    var p = products[i];
    if (search) {
      var hay = (String(p.name || '') + ' ' + String(p.sku || '')).toLowerCase();
      if (hay.indexOf(search) === -1) continue;
    }
    p.price = Number(p.price) || 0;
    p.stock = Number(p.stock) || 0;
    p.is_active = salesToBool_(p.is_active);
    result.push(p);
  }
  return result;
}

/**
 * Get a single product by ID.
 * @param {string} productId
 * @param {boolean=} includeInactive
 * @return {Object}
 */
function salesGetProductDetail(productId, includeInactive) {
  var pid = String(productId || '').trim();
  if (!pid) {
    throw SalesError_('VALIDATION_ERROR', 'product_id is required.');
  }
  var product = dbFindById_('Products', 'product_id', pid);
  if (!product) {
    throw SalesError_('NOT_FOUND', 'Product not found.');
  }
  var active = salesToBool_(product.is_active);
  if (!includeInactive && !active) {
    throw SalesError_('NOT_FOUND', 'Product is not available.');
  }
  product.price = Number(product.price) || 0;
  product.stock = Number(product.stock) || 0;
  product.is_active = active;
  return product;
}

/**
 * Create a new product (Admin).
 * @param {Object} payload
 * @param {string} actor
 * @return {Object}
 */
function salesCreateProduct(payload, actor) {
  var data = payload || {};
  var sku = String(data.sku || '').trim().toUpperCase();
  var name = String(data.name || '').trim();
  var description = String(data.description || '').trim();
  var category = String(data.category || '').trim();

  if (!sku || !/^[A-Z0-9_-]{2,32}$/.test(sku)) {
    throw SalesError_('VALIDATION_ERROR', 'Invalid SKU format (2-32 alphanumeric, - or _).');
  }
  if (!name || name.length > 120) {
    throw SalesError_('VALIDATION_ERROR', 'Product name is required (max 120 chars).');
  }
  if (!category || category.length > 60) {
    throw SalesError_('VALIDATION_ERROR', 'Product category is required.');
  }

  var price = salesRequireInt_(Number(data.price), 'price', 0);
  var stock = salesRequireInt_(Number(data.stock !== undefined ? data.stock : 0), 'stock', 0);
  var imageUrl = salesValidateImageUrl_(data.image_url);
  var isActive = data.is_active !== undefined ? salesToBool_(data.is_active) : true;

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  var created;

  try {
    var existing = dbReadAll_('Products');
    for (var i = 0; i < existing.length; i++) {
      if (String(existing[i].sku || '').trim().toUpperCase() === sku) {
        throw SalesError_('CONFLICT', 'SKU already exists: ' + sku);
      }
    }

    var now = dbNowIso_();
    var productId = dbGenerateId_('PRD');
    created = {
      product_id: productId,
      sku: sku,
      name: name,
      description: description,
      category: category,
      price: price,
      stock: stock,
      image_url: imageUrl,
      is_active: isActive,
      created_at: now,
      updated_at: now
    };

    dbInsert_('Products', created);

    if (stock > 0) {
      dbInsert_('Inventory', {
        inventory_id: dbGenerateId_('INV'),
        product_id: productId,
        movement_type: 'STOCK_IN',
        quantity: stock,
        stock_before: 0,
        stock_after: stock,
        reference_id: productId,
        idempotency_key: '',
        note: 'Initial product stock',
        created_by: actor || 'admin',
        created_at: now
      });
    }
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }

  dbLog_('INFO', 'Sales', 'PRODUCT_CREATED', created.product_id, 'Created product ' + sku);
  return created;
}

/**
 * Update an existing product (Admin).
 * @param {string} productId
 * @param {Object} payload
 * @param {string} actor
 * @return {Object}
 */
function salesUpdateProduct(productId, payload, actor) {
  var pid = String(productId || '').trim();
  if (!pid) {
    throw SalesError_('VALIDATION_ERROR', 'product_id is required.');
  }
  var data = payload || {};

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  var updated;

  try {
    var existing = dbReadAll_('Products');
    var current = null;
    for (var i = 0; i < existing.length; i++) {
      if (String(existing[i].product_id) === pid) {
        current = existing[i];
        break;
      }
    }
    if (!current) {
      throw SalesError_('NOT_FOUND', 'Product not found.');
    }

    var updates = { updated_at: dbNowIso_() };

    if (data.sku !== undefined) {
      var sku = String(data.sku || '').trim().toUpperCase();
      if (!/^[A-Z0-9_-]{2,32}$/.test(sku)) {
        throw SalesError_('VALIDATION_ERROR', 'Invalid SKU format.');
      }
      for (var j = 0; j < existing.length; j++) {
        if (existing[j].product_id !== pid && String(existing[j].sku || '').toUpperCase() === sku) {
          throw SalesError_('CONFLICT', 'SKU already exists: ' + sku);
        }
      }
      updates.sku = sku;
    }

    if (data.name !== undefined) {
      var name = String(data.name || '').trim();
      if (!name || name.length > 120) {
        throw SalesError_('VALIDATION_ERROR', 'Invalid product name.');
      }
      updates.name = name;
    }

    if (data.description !== undefined) {
      updates.description = String(data.description || '').trim();
    }

    if (data.category !== undefined) {
      var cat = String(data.category || '').trim();
      if (!cat || cat.length > 60) {
        throw SalesError_('VALIDATION_ERROR', 'Invalid product category.');
      }
      updates.category = cat;
    }

    if (data.price !== undefined) {
      updates.price = salesRequireInt_(Number(data.price), 'price', 0);
    }

    if (data.image_url !== undefined) {
      updates.image_url = salesValidateImageUrl_(data.image_url);
    }

    if (data.is_active !== undefined) {
      updates.is_active = salesToBool_(data.is_active);
    }

    updated = dbUpdateById_('Products', 'product_id', pid, updates);
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }

  dbLog_('INFO', 'Sales', 'PRODUCT_UPDATED', pid, 'Updated by ' + (actor || 'admin'));
  return updated;
}

/**
 * Activate or deactivate a product without deleting history.
 * @param {string} productId
 * @param {boolean} isActive
 * @param {string} actor
 * @return {Object}
 */
function salesSetProductActive(productId, isActive, actor) {
  return salesUpdateProduct(productId, { is_active: Boolean(isActive) }, actor);
}

/* =====================================================
 * INVENTORY MANAGEMENT
 * ===================================================== */

/**
 * Adjust product stock under LockService with audit trail and idempotency.
 * @param {Object} payload
 * @param {string} actor
 * @return {Object}
 */
function salesAdjustStock(payload, actor) {
  var data = payload || {};
  var pid = String(data.product_id || '').trim();
  var movementType = String(data.movement_type || '').trim().toUpperCase();
  var note = String(data.note || '').trim().slice(0, 250);
  var idempotencyKey = String(data.idempotency_key || '').trim();

  if (!pid) {
    throw SalesError_('VALIDATION_ERROR', 'product_id is required.');
  }
  if (['STOCK_IN', 'STOCK_OUT', 'ADJUSTMENT'].indexOf(movementType) === -1) {
    throw SalesError_('VALIDATION_ERROR', 'Invalid movement_type. Use STOCK_IN, STOCK_OUT, or ADJUSTMENT.');
  }

  var qty = salesRequireInt_(Number(data.quantity), 'quantity', movementType === 'ADJUSTMENT' ? 0 : 1);

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  var result;

  try {
    if (idempotencyKey) {
      var existingMoves = dbFindWhere_('Inventory', function (m) {
        return String(m.idempotency_key || '') === idempotencyKey;
      });
      if (existingMoves.length > 0) {
        var currentProd = dbFindById_('Products', 'product_id', pid);
        return {
          idempotentReplay: true,
          movement: existingMoves[0],
          product: currentProd
        };
      }
    }

    var product = dbFindById_('Products', 'product_id', pid);
    if (!product) {
      throw SalesError_('NOT_FOUND', 'Product not found.');
    }

    var stockBefore = Number(product.stock) || 0;
    var stockAfter;
    var recordedQty;

    if (movementType === 'STOCK_IN') {
      stockAfter = stockBefore + qty;
      recordedQty = qty;
    } else if (movementType === 'STOCK_OUT') {
      if (stockBefore < qty) {
        throw SalesError_('INSUFFICIENT_STOCK', 'Insufficient stock for STOCK_OUT.');
      }
      stockAfter = stockBefore - qty;
      recordedQty = qty;
    } else {
      // ADJUSTMENT sets target stock level >= 0
      stockAfter = qty;
      recordedQty = Math.abs(stockAfter - stockBefore);
    }

    var now = dbNowIso_();
    var updatedProduct = dbUpdateById_('Products', 'product_id', pid, {
      stock: stockAfter,
      updated_at: now
    });

    var movement = {
      inventory_id: dbGenerateId_('INV'),
      product_id: pid,
      movement_type: movementType,
      quantity: recordedQty,
      stock_before: stockBefore,
      stock_after: stockAfter,
      reference_id: String(data.reference_id || pid),
      idempotency_key: idempotencyKey,
      note: note,
      created_by: actor || 'admin',
      created_at: now
    };
    dbInsert_('Inventory', movement);
    SpreadsheetApp.flush();

    result = {
      idempotentReplay: false,
      movement: movement,
      product: updatedProduct
    };
  } finally {
    lock.releaseLock();
  }

  dbLog_('INFO', 'Sales', 'STOCK_' + movementType, pid, 'Before: ' + result.movement.stock_before + ', After: ' + result.movement.stock_after);
  return result;
}

/**
 * Get inventory movement history.
 * @param {Object=} params
 * @return {Object}
 */
function salesGetInventoryMovements(params) {
  var opts = params || {};
  var productId = String(opts.product_id || '').trim();
  return dbQuery_('Inventory', {
    filter: productId ? function (r) { return r.product_id === productId; } : null,
    sortBy: 'created_at',
    sortDir: 'desc',
    page: opts.page || 1,
    pageSize: opts.pageSize || 50
  });
}

/**
 * Get active products with stock at or below threshold.
 * @param {number=} threshold
 * @return {Object[]}
 */
function salesGetLowStockProducts(threshold) {
  var limit = threshold !== undefined ? Number(threshold) : SALES_LOW_STOCK_THRESHOLD_;
  var products = dbReadAll_('Products');
  var low = [];
  for (var i = 0; i < products.length; i++) {
    var p = products[i];
    if (salesToBool_(p.is_active) && (Number(p.stock) || 0) <= limit) {
      low.push({
        product_id: p.product_id,
        sku: p.sku,
        name: p.name,
        stock: Number(p.stock) || 0
      });
    }
  }
  return low;
}

/* =====================================================
 * CHECKOUT, ORDERS & TRANSACTION INTEGRITY
 * ===================================================== */

/**
 * Generate a human-readable order number.
 * @return {string}
 */
function salesGenerateOrderNumber_() {
  var datePart = Utilities.formatDate(new Date(), 'Asia/Jakarta', 'yyyyMMdd');
  var randPart = Utilities.getUuid().replace(/-/g, '').slice(0, 4).toUpperCase();
  return 'CR-' + datePart + '-' + randPart;
}

/**
 * Compensate a partially written order if a failure occurs mid-checkout.
 * Never deletes historical records; restores reserved stock and marks order CANCELLED.
 * @param {Object} state
 * @param {string} orderId
 * @param {string} reason
 */
function salesCompensateFailedOrder_(state, orderId, reason) {
  try {
    var now = dbNowIso_();
    for (var i = 0; i < state.stockUpdated.length; i++) {
      var item = state.stockUpdated[i];
      dbUpdateById_('Products', 'product_id', item.product_id, {
        stock: item.prevStock,
        updated_at: now
      });
    }
    if (state.orderInserted) {
      dbUpdateById_('Orders', 'order_id', orderId, {
        order_status: ORDER_STATUSES_.CANCELLED,
        notes: 'RECOVERY: ' + String(reason || '').slice(0, 180),
        updated_at: now
      });
    }
    SpreadsheetApp.flush();
  } catch (compErr) {
    dbLog_('CRITICAL', 'Sales', 'COMPENSATION_FAILED', orderId, compErr.message);
  }
  dbLog_('ERROR', 'Sales', 'ORDER_CREATE_RECOVERY', orderId, reason);
}

/**
 * Create an order from a validated cart with server-side pricing, stock reservation,
 * idempotency protection, and partial-failure compensation.
 * @param {Object} payload
 * @return {Object}
 */
function salesCreateOrder(payload) {
  var data = payload || {};
  var customerName = String(data.customer_name || '').trim();
  var customerPhone = String(data.customer_phone || '').trim();
  var orderType = String(data.order_type || 'PICKUP').trim().toUpperCase();
  var idempotencyKey = String(data.idempotency_key || '').trim();
  var notes = String(data.notes || '').trim();

  if (!customerName || customerName.length > 100) {
    throw SalesError_('VALIDATION_ERROR', 'customer_name is required (max 100 chars).');
  }
  if (!/^[0-9+\-\s]{8,20}$/.test(customerPhone)) {
    throw SalesError_('VALIDATION_ERROR', 'Valid customer_phone is required (8-20 digits).');
  }
  if (['PICKUP', 'DELIVERY', 'DINE_IN'].indexOf(orderType) === -1) {
    throw SalesError_('VALIDATION_ERROR', 'Invalid order_type. Use PICKUP, DELIVERY, or DINE_IN.');
  }
  if (!idempotencyKey || idempotencyKey.length > 100) {
    throw SalesError_('VALIDATION_ERROR', 'idempotency_key is required (max 100 chars).');
  }
  if (notes.length > 300) {
    throw SalesError_('VALIDATION_ERROR', 'notes must not exceed 300 chars.');
  }

  var rawItems = data.items;
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw SalesError_('VALIDATION_ERROR', 'Cart cannot be empty.');
  }
  if (rawItems.length > SALES_MAX_CART_ITEMS_) {
    throw SalesError_('VALIDATION_ERROR', 'Cart exceeds maximum of ' + SALES_MAX_CART_ITEMS_ + ' items.');
  }

  // Merge duplicate product_ids and validate quantities strictly
  var mergedMap = {};
  var productIds = [];
  for (var i = 0; i < rawItems.length; i++) {
    var entry = rawItems[i] || {};
    var pid = String(entry.product_id || '').trim();
    if (!pid) {
      throw SalesError_('VALIDATION_ERROR', 'Each cart item must have a product_id.');
    }
    var qty = salesRequireInt_(entry.quantity, 'quantity', 1, SALES_MAX_ITEM_QTY_);
    if (!Object.prototype.hasOwnProperty.call(mergedMap, pid)) {
      mergedMap[pid] = 0;
      productIds.push(pid);
    }
    mergedMap[pid] += qty;
    if (mergedMap[pid] > SALES_MAX_ITEM_QTY_) {
      throw SalesError_('VALIDATION_ERROR', 'Quantity for product ' + pid + ' exceeds max ' + SALES_MAX_ITEM_QTY_ + '.');
    }
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);

  var orderRecord;
  var itemRecords = [];
  var paymentRecord;
  var lowStockAlerts = [];

  try {
    // 1. Idempotency check with cart/payload binding
    var existingOrders = dbFindWhere_('Orders', function (o) {
      return String(o.idempotency_key || '') === idempotencyKey;
    });
    if (existingOrders.length > 0) {
      var prevOrder = existingOrders[0];
      var prevItems = dbFindWhere_('Order_Items', function (it) {
        return it.order_id === prevOrder.order_id;
      });
      // Verify normalized cart matches previous order
      var prevQtyByProd = {};
      for (var pi = 0; pi < prevItems.length; pi++) {
        prevQtyByProd[prevItems[pi].product_id] = Number(prevItems[pi].quantity) || 0;
      }
      var mismatch = Object.keys(prevQtyByProd).length !== productIds.length;
      if (!mismatch) {
        for (var pk = 0; pk < productIds.length; pk++) {
          if (prevQtyByProd[productIds[pk]] !== mergedMap[productIds[pk]]) {
            mismatch = true;
            break;
          }
        }
      }
      if (mismatch) {
        throw SalesError_('CONFLICT', 'idempotency_key was already used for a different cart payload.');
      }
      var prevPayments = dbFindWhere_('Payments', function (pm) {
        return pm.order_id === prevOrder.order_id;
      });
      return {
        idempotentReplay: true,
        order: prevOrder,
        items: prevItems,
        payment: prevPayments[0] || null
      };
    }

    // 2. Read current products from DB
    var allProducts = dbReadAll_('Products');
    var productById = {};
    for (var pIdx = 0; pIdx < allProducts.length; pIdx++) {
      productById[allProducts[pIdx].product_id] = allProducts[pIdx];
    }

    // 3. Validate availability, active state, stock, and compute server-side total
    var now = dbNowIso_();
    var config = chickurollConfig_();
    var expMs = (parseInt(config.ORDER_EXPIRATION_MINUTES, 10) || 30) * 60 * 1000;
    var expiresAt = new Date(Date.now() + expMs).toISOString();

    var orderId = dbGenerateId_('ORD');
    var orderNumber = salesGenerateOrderNumber_();
    var lookupToken = Utilities.getUuid().replace(/-/g, '').slice(0, 24);
    var subtotal = 0;
    var invRecords = [];
    var stockPlan = [];

    for (var k = 0; k < productIds.length; k++) {
      var id = productIds[k];
      var reqQty = mergedMap[id];
      var prod = productById[id];

      if (!prod) {
        throw SalesError_('NOT_FOUND', 'Product not found: ' + id);
      }
      if (!salesToBool_(prod.is_active)) {
        throw SalesError_('VALIDATION_ERROR', 'Product is inactive: ' + prod.name);
      }

      var currentStock = Number(prod.stock) || 0;
      if (currentStock < reqQty) {
        throw SalesError_('INSUFFICIENT_STOCK', 'Insufficient stock for ' + prod.name + ' (available: ' + currentStock + ').');
      }

      var unitPrice = Number(prod.price) || 0;
      var lineSubtotal = unitPrice * reqQty;
      subtotal += lineSubtotal;

      itemRecords.push({
        order_item_id: dbGenerateId_('OIT'),
        order_id: orderId,
        product_id: id,
        product_name: prod.name,
        unit_price: unitPrice,
        quantity: reqQty,
        subtotal: lineSubtotal,
        created_at: now
      });

      var nextStock = currentStock - reqQty;
      stockPlan.push({
        product_id: id,
        prevStock: currentStock,
        nextStock: nextStock
      });

      invRecords.push({
        inventory_id: dbGenerateId_('INV'),
        product_id: id,
        movement_type: 'RESERVATION',
        quantity: reqQty,
        stock_before: currentStock,
        stock_after: nextStock,
        reference_id: orderId,
        idempotency_key: idempotencyKey + ':' + id,
        note: 'Reserved for order ' + orderNumber,
        created_by: 'system',
        created_at: now
      });

      if (nextStock <= SALES_LOW_STOCK_THRESHOLD_) {
        lowStockAlerts.push({ product_id: id, name: prod.name, stock: nextStock });
      }
    }

    var discount = 0;
    var total = subtotal - discount;

    orderRecord = {
      order_id: orderId,
      order_number: orderNumber,
      lookup_token: lookupToken,
      customer_name: customerName,
      customer_phone: customerPhone,
      order_type: orderType,
      subtotal: subtotal,
      discount: discount,
      total: total,
      order_status: ORDER_STATUSES_.PENDING_PAYMENT,
      payment_status: PAYMENT_STATUSES_.UNPAID,
      idempotency_key: idempotencyKey,
      expires_at: expiresAt,
      notes: notes,
      created_at: now,
      updated_at: now
    };

    paymentRecord = {
      payment_id: dbGenerateId_('PAY'),
      order_id: orderId,
      payment_method: 'QRIS',
      amount: total,
      payment_status: PAYMENT_STATUSES_.UNPAID,
      payment_reference: '',
      verification_note: '',
      verified_by: '',
      verified_at: '',
      created_at: now,
      updated_at: now
    };

    // 4. Execute writes with compensation tracking
    var compState = {
      orderInserted: false,
      stockUpdated: []
    };

    try {
      dbInsert_('Orders', orderRecord);
      compState.orderInserted = true;

      dbInsertMany_('Order_Items', itemRecords);

      for (var s = 0; s < stockPlan.length; s++) {
        var sp = stockPlan[s];
        dbUpdateById_('Products', 'product_id', sp.product_id, {
          stock: sp.nextStock,
          updated_at: now
        });
        compState.stockUpdated.push(sp);
      }

      dbInsertMany_('Inventory', invRecords);
      dbInsert_('Payments', paymentRecord);
      SpreadsheetApp.flush();
    } catch (writeErr) {
      salesCompensateFailedOrder_(compState, orderId, writeErr.message);
      throw SalesError_('DATABASE_ERROR', 'Checkout failed safely; no partial order was finalized.');
    }
  } finally {
    lock.releaseLock();
  }

  // Outside lock: log and optional notification boundary
  dbLog_('INFO', 'Sales', 'ORDER_CREATED', orderRecord.order_id, 'Order ' + orderRecord.order_number + ' total Rp ' + orderRecord.total);
  telegramNotifyEvent_('ORDER_CREATED', orderRecord);
  for (var a = 0; a < lowStockAlerts.length; a++) {
    telegramNotifyEvent_('LOW_STOCK', lowStockAlerts[a]);
  }

  return {
    idempotentReplay: false,
    order: orderRecord,
    items: itemRecords,
    payment: paymentRecord
  };
}

/**
 * Release reserved stock for an order exactly once. Must be called inside LockService.
 * @param {string} orderId
 * @param {string} reason
 * @param {string} actor
 * @return {boolean} True if stock was released, false if already released
 */
function salesReleaseOrderStockLocked_(orderId, reason, actor) {
  var existingReleases = dbFindWhere_('Inventory', function (m) {
    return m.reference_id === orderId && m.movement_type === 'RELEASE';
  });
  if (existingReleases.length > 0) {
    return false;
  }

  var items = dbFindWhere_('Order_Items', function (it) {
    return it.order_id === orderId;
  });
  if (items.length === 0) {
    return false;
  }

  var now = dbNowIso_();
  var invRecords = [];
  for (var i = 0; i < items.length; i++) {
    var item = items[i];
    var prod = dbFindById_('Products', 'product_id', item.product_id);
    if (!prod) continue;

    var before = Number(prod.stock) || 0;
    var qty = Number(item.quantity) || 0;
    var after = before + qty;

    dbUpdateById_('Products', 'product_id', item.product_id, {
      stock: after,
      updated_at: now
    });

    invRecords.push({
      inventory_id: dbGenerateId_('INV'),
      product_id: item.product_id,
      movement_type: 'RELEASE',
      quantity: qty,
      stock_before: before,
      stock_after: after,
      reference_id: orderId,
      idempotency_key: 'RELEASE:' + orderId + ':' + item.product_id,
      note: reason || 'Order stock release',
      created_by: actor || 'system',
      created_at: now
    });
  }

  if (invRecords.length > 0) {
    dbInsertMany_('Inventory', invRecords);
  }
  return true;
}

/**
 * Public order status lookup using order_number + opaque lookup_token.
 * Returns only minimal non-sensitive order details.
 * @param {string} orderNumber
 * @param {string} lookupToken
 * @return {Object}
 */
function salesGetPublicOrderStatus(orderNumber, lookupToken) {
  var num = String(orderNumber || '').trim();
  var tok = String(lookupToken || '').trim();
  if (!num || !tok) {
    throw SalesError_('VALIDATION_ERROR', 'order_number and lookup_token are required.');
  }

  var orders = dbFindWhere_('Orders', function (o) {
    return String(o.order_number) === num;
  });
  if (orders.length === 0 || !constantTimeEquals_(String(orders[0].lookup_token || ''), tok)) {
    throw SalesError_('NOT_FOUND', 'Order not found.');
  }

  var order = orders[0];
  var items = dbFindWhere_('Order_Items', function (it) {
    return it.order_id === order.order_id;
  });

  return {
    order_number: order.order_number,
    order_type: order.order_type,
    subtotal: Number(order.subtotal) || 0,
    discount: Number(order.discount) || 0,
    total: Number(order.total) || 0,
    order_status: order.order_status,
    payment_status: order.payment_status,
    expires_at: order.expires_at,
    created_at: order.created_at,
    items: items.map(function (it) {
      return {
        product_name: it.product_name,
        unit_price: Number(it.unit_price) || 0,
        quantity: Number(it.quantity) || 0,
        subtotal: Number(it.subtotal) || 0
      };
    })
  };
}

/**
 * Cancel an eligible unpaid order and release reserved stock once.
 * @param {string} orderId
 * @param {string} reason
 * @param {string} actor
 * @param {boolean=} isPublicCustomer
 * @return {Object}
 */
function salesCancelOrder(orderId, reason, actor, isPublicCustomer) {
  var oid = String(orderId || '').trim();
  if (!oid) {
    throw SalesError_('VALIDATION_ERROR', 'order_id is required.');
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  var updatedOrder;
  var released = false;

  try {
    var order = dbFindById_('Orders', 'order_id', oid);
    if (!order) {
      throw SalesError_('NOT_FOUND', 'Order not found.');
    }

    if (order.payment_status === PAYMENT_STATUSES_.PAID) {
      throw SalesError_('INVALID_ORDER_STATE', 'Paid orders cannot be cancelled via unpaid cancellation.');
    }

    if (isPublicCustomer && order.order_status !== ORDER_STATUSES_.PENDING_PAYMENT) {
      throw SalesError_('INVALID_ORDER_STATE', 'Only PENDING_PAYMENT orders can be cancelled.');
    }

    if (ORDER_TRANSITIONS_[order.order_status].indexOf(ORDER_STATUSES_.CANCELLED) === -1) {
      throw SalesError_('INVALID_ORDER_STATE', 'Cannot cancel order in state: ' + order.order_status);
    }

    released = salesReleaseOrderStockLocked_(oid, reason || 'Order cancelled', actor);
    updatedOrder = dbUpdateById_('Orders', 'order_id', oid, {
      order_status: ORDER_STATUSES_.CANCELLED,
      updated_at: dbNowIso_()
    });
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }

  dbLog_('INFO', 'Sales', 'ORDER_CANCELLED', oid, 'Released stock: ' + released);
  return {
    order: updatedOrder,
    stockReleased: released
  };
}

/**
 * Expire overdue PENDING_PAYMENT orders and release their stock once.
 * @param {string=} actor
 * @return {Object}
 */
function salesExpireOverdueOrders(actor) {
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  var expiredIds = [];

  try {
    var nowMs = Date.now();
    var nowIso = dbNowIso_();
    var orders = dbReadAll_('Orders');

    for (var i = 0; i < orders.length; i++) {
      var o = orders[i];
      if (
        o.order_status === ORDER_STATUSES_.PENDING_PAYMENT &&
        (o.payment_status === PAYMENT_STATUSES_.UNPAID || o.payment_status === PAYMENT_STATUSES_.REJECTED) &&
        o.expires_at
      ) {
        var expMs = new Date(o.expires_at).getTime();
        if (!isNaN(expMs) && nowMs > expMs) {
          salesReleaseOrderStockLocked_(o.order_id, 'Order expired', actor || 'system');
          dbUpdateById_('Orders', 'order_id', o.order_id, {
            order_status: ORDER_STATUSES_.EXPIRED,
            updated_at: nowIso
          });
          expiredIds.push(o.order_id);
        }
      }
    }
    if (expiredIds.length > 0) {
      SpreadsheetApp.flush();
    }
  } finally {
    lock.releaseLock();
  }

  if (expiredIds.length > 0) {
    dbLog_('INFO', 'Sales', 'ORDERS_EXPIRED', expiredIds.join(','), 'Expired ' + expiredIds.length + ' order(s)');
  }

  return {
    expiredCount: expiredIds.length,
    expiredOrderIds: expiredIds
  };
}

/**
 * Update order status following the order state machine (Admin).
 * @param {string} orderId
 * @param {string} newStatus
 * @param {string} actor
 * @return {Object}
 */
function salesUpdateOrderStatus(orderId, newStatus, actor) {
  var oid = String(orderId || '').trim();
  var target = String(newStatus || '').trim().toUpperCase();
  if (!oid || !target) {
    throw SalesError_('VALIDATION_ERROR', 'order_id and new_status are required.');
  }
  if (!Object.prototype.hasOwnProperty.call(ORDER_TRANSITIONS_, target)) {
    throw SalesError_('VALIDATION_ERROR', 'Unknown order_status: ' + target);
  }
  if (target === ORDER_STATUSES_.CANCELLED) {
    return salesCancelOrder(oid, 'Cancelled by administrator', actor, false).order;
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  var updated;

  try {
    var order = dbFindById_('Orders', 'order_id', oid);
    if (!order) {
      throw SalesError_('NOT_FOUND', 'Order not found.');
    }

    var allowed = ORDER_TRANSITIONS_[order.order_status] || [];
    if (allowed.indexOf(target) === -1) {
      throw SalesError_('INVALID_ORDER_STATE', 'Transition from ' + order.order_status + ' to ' + target + ' is not allowed.');
    }

    if (target === ORDER_STATUSES_.CONFIRMED && order.payment_status !== PAYMENT_STATUSES_.PAID) {
      throw SalesError_('PAYMENT_VERIFICATION_REQUIRED', 'Order cannot be CONFIRMED before payment is verified as PAID.');
    }

    if (target === ORDER_STATUSES_.EXPIRED) {
      salesReleaseOrderStockLocked_(oid, 'Expired by administrator', actor);
    }

    updated = dbUpdateById_('Orders', 'order_id', oid, {
      order_status: target,
      updated_at: dbNowIso_()
    });
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }

  dbLog_('INFO', 'Sales', 'ORDER_STATUS_CHANGED', oid, 'New status: ' + target);
  var statusEventMap = {
    PROCESSING: 'ORDER_PROCESSING',
    READY: 'ORDER_READY',
    COMPLETED: 'ORDER_COMPLETED',
    CANCELLED: 'ORDER_CANCELLED'
  };
  telegramNotifyEvent_(statusEventMap[target] || 'ORDER_STATUS_CHANGED', updated);
  return updated;
}

/**
 * List orders with optional status filter and pagination (Admin).
 * @param {Object=} params
 * @return {Object}
 */
function salesListOrders(params) {
  var opts = params || {};
  var status = String(opts.order_status || '').trim().toUpperCase();
  return dbQuery_('Orders', {
    filter: status ? function (o) { return o.order_status === status; } : null,
    sortBy: 'created_at',
    sortDir: 'desc',
    page: opts.page || 1,
    pageSize: opts.pageSize || 50
  });
}

/**
 * Get full order detail including items and payment (Admin).
 * @param {string} orderId
 * @return {Object}
 */
function salesGetOrderDetail(orderId) {
  var oid = String(orderId || '').trim();
  if (!oid) {
    throw SalesError_('VALIDATION_ERROR', 'order_id is required.');
  }
  var order = dbFindById_('Orders', 'order_id', oid);
  if (!order) {
    throw SalesError_('NOT_FOUND', 'Order not found.');
  }
  var items = dbFindWhere_('Order_Items', function (it) { return it.order_id === oid; });
  var payments = dbFindWhere_('Payments', function (pm) { return pm.order_id === oid; });
  return {
    order: order,
    items: items,
    payment: payments[0] || null
  };
}

/* =====================================================
 * QRIS PAYMENT & MANUAL VERIFICATION
 * ===================================================== */

/**
 * Customer submits QRIS payment confirmation (never sets PAID directly).
 * @param {Object} payload
 * @return {Object}
 */
function salesSubmitPaymentConfirmation(payload) {
  var data = payload || {};
  var orderNumber = String(data.order_number || '').trim();
  var lookupToken = String(data.lookup_token || '').trim();
  var paymentRef = String(data.payment_reference || '').trim().slice(0, 100);

  if (!orderNumber || !lookupToken) {
    throw SalesError_('VALIDATION_ERROR', 'order_number and lookup_token are required.');
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  var updatedPayment;
  var updatedOrder;

  try {
    var orders = dbFindWhere_('Orders', function (o) {
      return String(o.order_number) === orderNumber;
    });
    if (orders.length === 0 || !constantTimeEquals_(String(orders[0].lookup_token || ''), lookupToken)) {
      throw SalesError_('NOT_FOUND', 'Order not found.');
    }

    var order = orders[0];
    if (order.order_status !== ORDER_STATUSES_.PENDING_PAYMENT) {
      throw SalesError_('INVALID_ORDER_STATE', 'Order is not awaiting payment.');
    }
    if (order.payment_status === PAYMENT_STATUSES_.PAID) {
      throw SalesError_('CONFLICT', 'Order is already paid.');
    }
    if (order.expires_at && Date.now() > new Date(order.expires_at).getTime()) {
      throw SalesError_('INVALID_ORDER_STATE', 'Order has expired.');
    }

    var payments = dbFindWhere_('Payments', function (p) {
      return p.order_id === order.order_id;
    });
    if (payments.length === 0) {
      throw SalesError_('NOT_FOUND', 'Payment record not found.');
    }
    var payment = payments[0];

    var now = dbNowIso_();
    updatedPayment = dbUpdateById_('Payments', 'payment_id', payment.payment_id, {
      payment_status: PAYMENT_STATUSES_.PENDING_VERIFICATION,
      payment_reference: paymentRef,
      updated_at: now
    });
    updatedOrder = dbUpdateById_('Orders', 'order_id', order.order_id, {
      payment_status: PAYMENT_STATUSES_.PENDING_VERIFICATION,
      updated_at: now
    });
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }

  dbLog_('INFO', 'Sales', 'PAYMENT_SUBMITTED', updatedOrder.order_id, 'Pending manual verification');
  telegramNotifyEvent_('PAYMENT_SUBMITTED', {
    order_id: updatedOrder.order_id,
    order_number: updatedOrder.order_number,
    amount: updatedOrder.total,
    payment_reference: updatedPayment.payment_reference
  });
  return {
    order_number: updatedOrder.order_number,
    order_status: updatedOrder.order_status,
    payment_status: updatedPayment.payment_status,
    payment_reference: updatedPayment.payment_reference
  };
}

/**
 * List payments awaiting manual verification (Admin).
 * @return {Object[]}
 */
function salesListPendingPayments() {
  var payments = dbFindWhere_('Payments', function (p) {
    return p.payment_status === PAYMENT_STATUSES_.PENDING_VERIFICATION;
  });
  var orders = dbReadAll_('Orders');
  var orderMap = {};
  for (var i = 0; i < orders.length; i++) {
    orderMap[orders[i].order_id] = orders[i];
  }
  return payments.map(function (p) {
    var ord = orderMap[p.order_id] || {};
    return {
      payment_id: p.payment_id,
      order_id: p.order_id,
      order_number: ord.order_number || '',
      customer_name: ord.customer_name || '',
      amount: Number(p.amount) || 0,
      order_total: Number(ord.total) || 0,
      payment_method: p.payment_method,
      payment_status: p.payment_status,
      payment_reference: p.payment_reference,
      created_at: p.created_at,
      updated_at: p.updated_at
    };
  });
}

/**
 * Manually verify a QRIS payment (Admin). Idempotent, checks amount & reference reuse,
 * transitions order to CONFIRMED without deducting stock a second time.
 * @param {string} paymentId
 * @param {string} note
 * @param {string} actor
 * @return {Object}
 */
function salesVerifyPayment(paymentId, note, actor) {
  var payId = String(paymentId || '').trim();
  if (!payId) {
    throw SalesError_('VALIDATION_ERROR', 'payment_id is required.');
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  var updatedPayment;
  var updatedOrder;

  try {
    var payment = dbFindById_('Payments', 'payment_id', payId);
    if (!payment) {
      throw SalesError_('NOT_FOUND', 'Payment not found.');
    }
    if (payment.payment_status === PAYMENT_STATUSES_.PAID) {
      throw SalesError_('CONFLICT', 'Payment is already verified as PAID.');
    }

    var order = dbFindById_('Orders', 'order_id', payment.order_id);
    if (!order) {
      throw SalesError_('NOT_FOUND', 'Associated order not found.');
    }
    if (order.order_status === ORDER_STATUSES_.CANCELLED || order.order_status === ORDER_STATUSES_.EXPIRED) {
      throw SalesError_('INVALID_ORDER_STATE', 'Cannot verify payment for ' + order.order_status + ' order.');
    }
    if (Number(payment.amount) !== Number(order.total)) {
      throw SalesError_('VALIDATION_ERROR', 'Payment amount does not match order total.');
    }

    var ref = String(payment.payment_reference || '').trim();
    if (ref) {
      var dupRefs = dbFindWhere_('Payments', function (p) {
        return p.payment_id !== payId &&
          p.payment_status === PAYMENT_STATUSES_.PAID &&
          String(p.payment_reference || '').trim() === ref;
      });
      if (dupRefs.length > 0) {
        throw SalesError_('CONFLICT', 'Duplicate payment_reference detected.');
      }
    }

    var now = dbNowIso_();
    updatedPayment = dbUpdateById_('Payments', 'payment_id', payId, {
      payment_status: PAYMENT_STATUSES_.PAID,
      verification_note: String(note || '').trim().slice(0, 250),
      verified_by: actor || 'admin',
      verified_at: now,
      updated_at: now
    });

    updatedOrder = dbUpdateById_('Orders', 'order_id', order.order_id, {
      payment_status: PAYMENT_STATUSES_.PAID,
      order_status: ORDER_STATUSES_.CONFIRMED,
      updated_at: now
    });
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }

  dbLog_('INFO', 'Sales', 'PAYMENT_VERIFIED', updatedOrder.order_id, 'Verified by ' + (actor || 'admin'));
  telegramNotifyEvent_('PAYMENT_VERIFIED', {
    order_id: updatedOrder.order_id,
    order_number: updatedOrder.order_number,
    amount: updatedPayment.amount,
    verified_by: updatedPayment.verified_by
  });

  return {
    payment: updatedPayment,
    order: updatedOrder
  };
}

/**
 * Reject a payment submission (Admin). Order remains PENDING_PAYMENT if not expired.
 * @param {string} paymentId
 * @param {string} note
 * @param {string} actor
 * @return {Object}
 */
function salesRejectPayment(paymentId, note, actor) {
  var payId = String(paymentId || '').trim();
  if (!payId) {
    throw SalesError_('VALIDATION_ERROR', 'payment_id is required.');
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  var updatedPayment;
  var updatedOrder;

  try {
    var payment = dbFindById_('Payments', 'payment_id', payId);
    if (!payment) {
      throw SalesError_('NOT_FOUND', 'Payment not found.');
    }
    if (payment.payment_status === PAYMENT_STATUSES_.PAID) {
      throw SalesError_('CONFLICT', 'Cannot reject a payment already verified as PAID.');
    }

    var now = dbNowIso_();
    updatedPayment = dbUpdateById_('Payments', 'payment_id', payId, {
      payment_status: PAYMENT_STATUSES_.REJECTED,
      verification_note: String(note || '').trim().slice(0, 250),
      verified_by: actor || 'admin',
      verified_at: now,
      updated_at: now
    });

    updatedOrder = dbUpdateById_('Orders', 'order_id', payment.order_id, {
      payment_status: PAYMENT_STATUSES_.REJECTED,
      updated_at: now
    });
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }

  dbLog_('WARN', 'Sales', 'PAYMENT_REJECTED', updatedOrder.order_id, 'Rejected by ' + (actor || 'admin'));
  telegramNotifyEvent_('PAYMENT_REJECTED', {
    order_id: updatedOrder.order_id,
    order_number: updatedOrder.order_number,
    amount: updatedPayment.amount,
    note: updatedPayment.verification_note
  });
  return {
    payment: updatedPayment,
    order: updatedOrder
  };
}

/* =====================================================
 * SALES ANALYTICS, VOICE POLLING & RECONCILIATION
 * ===================================================== */

/**
 * Compute sales analytics from verified PAID payments using Asia/Jakarta boundaries.
 * Supports optional startDate/endDate (yyyy-MM-dd) filtering.
 * @param {Object=} params
 * @return {Object}
 */
function salesGetAnalytics(params) {
  var opts = params || {};
  var startDate = String(opts.startDate || '').trim();
  var endDate = String(opts.endDate || '').trim();
  var includeDemo = Boolean(opts.includeDemo);

  var allOrders = dbReadAll_('Orders');
  var allPayments = dbReadAll_('Payments');
  var allItems = dbReadAll_('Order_Items');
  var lowStock = salesGetLowStockProducts(SALES_LOW_STOCK_THRESHOLD_);

  var demoOrderCount = 0;
  var orders = [];
  for (var oi = 0; oi < allOrders.length; oi++) {
    var isDemoOrd = String(allOrders[oi].order_id || '').indexOf('DEMO_') === 0;
    if (isDemoOrd) demoOrderCount++;
    if (includeDemo || !isDemoOrd) {
      orders.push(allOrders[oi]);
    }
  }

  var payments = [];
  for (var pi = 0; pi < allPayments.length; pi++) {
    var isDemoPay = String(allPayments[pi].order_id || '').indexOf('DEMO_') === 0;
    if (includeDemo || !isDemoPay) {
      payments.push(allPayments[pi]);
    }
  }

  var items = [];
  for (var ii = 0; ii < allItems.length; ii++) {
    var isDemoItem = String(allItems[ii].order_id || '').indexOf('DEMO_') === 0;
    if (includeDemo || !isDemoItem) {
      items.push(allItems[ii]);
    }
  }

  var now = new Date();
  var todayJakarta = Utilities.formatDate(now, 'Asia/Jakarta', 'yyyy-MM-dd');
  var weekAgoJakarta = Utilities.formatDate(new Date(now.getTime() - 6 * 86400000), 'Asia/Jakarta', 'yyyy-MM-dd');
  var monthPrefix = todayJakarta.slice(0, 7);

  var totalOrders = orders.length;
  var paidOrders = 0;
  var pendingOrders = 0;
  var completedOrders = 0;
  var cancelledOrders = 0;
  var paidOrderIds = {};

  for (var i = 0; i < orders.length; i++) {
    var o = orders[i];
    if (o.order_status === ORDER_STATUSES_.PENDING_PAYMENT) {
      pendingOrders++;
    } else if (o.order_status === ORDER_STATUSES_.COMPLETED) {
      completedOrders++;
    } else if (o.order_status === ORDER_STATUSES_.CANCELLED || o.order_status === ORDER_STATUSES_.EXPIRED) {
      cancelledOrders++;
    }
    if (o.payment_status === PAYMENT_STATUSES_.PAID) {
      paidOrders++;
      paidOrderIds[o.order_id] = true;
    }
  }

  var totalVerifiedRevenue = 0;
  var todayVerifiedRevenue = 0;
  var weeklyRevenue = 0;
  var monthlyRevenue = 0;
  var periodRevenue = 0;
  var pendingPaymentCount = 0;
  var countedOrderPayments = {};
  var paidCount = 0;

  for (var p = 0; p < payments.length; p++) {
    var pay = payments[p];
    if (pay.payment_status === PAYMENT_STATUSES_.PENDING_VERIFICATION) {
      pendingPaymentCount++;
    } else if (pay.payment_status === PAYMENT_STATUSES_.PAID) {
      if (countedOrderPayments[pay.order_id]) {
        continue;
      }
      countedOrderPayments[pay.order_id] = true;
      paidCount++;
      var amt = Number(pay.amount) || 0;
      totalVerifiedRevenue += amt;

      var verDate = pay.verified_at ? new Date(pay.verified_at) : null;
      if (verDate && !isNaN(verDate.getTime())) {
        var verJakarta = Utilities.formatDate(verDate, 'Asia/Jakarta', 'yyyy-MM-dd');
        if (verJakarta === todayJakarta) {
          todayVerifiedRevenue += amt;
        }
        if (verJakarta >= weekAgoJakarta && verJakarta <= todayJakarta) {
          weeklyRevenue += amt;
        }
        if (verJakarta.slice(0, 7) === monthPrefix) {
          monthlyRevenue += amt;
        }
        if ((!startDate || verJakarta >= startDate) && (!endDate || verJakarta <= endDate)) {
          periodRevenue += amt;
        }
      }
    }
  }

  var totalProductsSold = 0;
  var productQtyMap = {};
  for (var it = 0; it < items.length; it++) {
    var item = items[it];
    if (!paidOrderIds[item.order_id]) {
      continue;
    }
    var qty = Number(item.quantity) || 0;
    totalProductsSold += qty;
    if (!productQtyMap[item.product_id]) {
      productQtyMap[item.product_id] = {
        product_id: item.product_id,
        product_name: item.product_name,
        quantity_sold: 0,
        revenue: 0
      };
    }
    productQtyMap[item.product_id].quantity_sold += qty;
    productQtyMap[item.product_id].revenue += Number(item.subtotal) || 0;
  }

  var bestSellingProducts = Object.keys(productQtyMap).map(function (k) {
    return productQtyMap[k];
  }).sort(function (a, b) {
    return b.quantity_sold - a.quantity_sold;
  });

  var bestSellingProduct = bestSellingProducts.length > 0 ? bestSellingProducts[0] : null;
  var averageOrderValue = paidCount > 0 ? Math.round(totalVerifiedRevenue / paidCount) : 0;

  return {
    timezone: 'Asia/Jakarta',
    date: todayJakarta,
    totalOrders: totalOrders,
    paidOrders: paidOrders,
    pendingOrders: pendingOrders,
    completedOrders: completedOrders,
    cancelledOrders: cancelledOrders,
    totalVerifiedRevenue: totalVerifiedRevenue,
    todayVerifiedRevenue: todayVerifiedRevenue,
    weeklyRevenue: weeklyRevenue,
    monthlyRevenue: monthlyRevenue,
    periodRevenue: periodRevenue,
    averageOrderValue: averageOrderValue,
    totalProductsSold: totalProductsSold,
    bestSellingProduct: bestSellingProduct,
    bestSellingProducts: bestSellingProducts.slice(0, 5),
    lowStockProducts: lowStock,
    pendingPaymentCount: pendingPaymentCount,
    includeDemo: includeDemo,
    demoOrdersCount: demoOrderCount
  };
}

/**
 * Lightweight incremental polling endpoint for Admin Smart Voice Notification.
 * Returns only orders created strictly after sinceIso.
 * @param {string=} sinceIso
 * @return {Object}
 */
function salesGetNewOrderEvents(sinceIso) {
  var serverTime = dbNowIso_();
  var orders = dbReadAll_('Orders');
  var sinceMs = sinceIso ? new Date(sinceIso).getTime() : 0;
  var events = [];

  if (sinceIso && !isNaN(sinceMs)) {
    for (var i = 0; i < orders.length; i++) {
      var o = orders[i];
      var createdMs = o.created_at ? new Date(o.created_at).getTime() : 0;
      if (createdMs > sinceMs) {
        events.push({
          order_id: o.order_id,
          order_number: o.order_number,
          total: Number(o.total) || 0,
          order_status: o.order_status,
          created_at: o.created_at
        });
      }
    }
    events.sort(function (a, b) {
      return a.created_at < b.created_at ? -1 : 1;
    });
  }

  return {
    serverTime: serverTime,
    events: events
  };
}

/**
 * Detect data inconsistencies across Products, Orders, Order_Items, and Payments.
 * Read-only diagnostic; never destroys or mutates historical records.
 * @return {Object}
 */
function salesGetSystemReconciliation() {
  var products = dbReadAll_('Products');
  var orders = dbReadAll_('Orders');
  var items = dbReadAll_('Order_Items');
  var payments = dbReadAll_('Payments');

  var issues = [];

  for (var p = 0; p < products.length; p++) {
    if ((Number(products[p].stock) || 0) < 0) {
      issues.push({
        type: 'NEGATIVE_STOCK',
        reference_id: products[p].product_id,
        detail: 'Product ' + products[p].sku + ' has negative stock: ' + products[p].stock
      });
    }
  }

  var itemsByOrder = {};
  for (var it = 0; it < items.length; it++) {
    itemsByOrder[items[it].order_id] = true;
  }
  var payByOrder = {};
  for (var pm = 0; pm < payments.length; pm++) {
    payByOrder[payments[pm].order_id] = payments[pm];
  }

  for (var o = 0; o < orders.length; o++) {
    var ord = orders[o];
    if (!itemsByOrder[ord.order_id]) {
      issues.push({
        type: 'ORDER_MISSING_ITEMS',
        reference_id: ord.order_id,
        detail: 'Order ' + ord.order_number + ' has no Order_Items.'
      });
    }
    if (!payByOrder[ord.order_id]) {
      issues.push({
        type: 'ORDER_MISSING_PAYMENT',
        reference_id: ord.order_id,
        detail: 'Order ' + ord.order_number + ' has no Payment record.'
      });
    }
    if (ord.payment_status === PAYMENT_STATUSES_.PAID && ord.order_status === ORDER_STATUSES_.PENDING_PAYMENT) {
      issues.push({
        type: 'PAID_ORDER_STILL_PENDING',
        reference_id: ord.order_id,
        detail: 'Order ' + ord.order_number + ' is PAID but still PENDING_PAYMENT.'
      });
    }
  }

  return {
    healthy: issues.length === 0,
    issueCount: issues.length,
    issues: issues,
    checkedAt: dbNowIso_()
  };
}

/* =====================================================
 * DEMO DATABASE SEEDING & CLEANUP ENGINE (M6-R2)
 * ===================================================== */

var DEMO_PRODUCTS_CATALOG_ = [
  { sku: 'DEMO-CK001', name: 'Chickuroll Original', category: 'Chicken Roll', price: 12000, stock: 50 },
  { sku: 'DEMO-CK002', name: 'Chickuroll Spicy', category: 'Chicken Roll', price: 15000, stock: 40 },
  { sku: 'DEMO-CK003', name: 'Chickuroll Cheese', category: 'Chicken Roll', price: 18000, stock: 35 },
  { sku: 'DEMO-CK004', name: 'Chickuroll Teriyaki', category: 'Chicken Roll', price: 17000, stock: 30 },
  { sku: 'DEMO-CK005', name: 'Chickuroll Mentai', category: 'Chicken Roll', price: 20000, stock: 25 },
  { sku: 'DEMO-CK006', name: 'Chickuroll BBQ', category: 'Chicken Roll', price: 17000, stock: 30 },
  { sku: 'DEMO-CK007', name: 'Chickuroll Combo', category: 'Paket', price: 25000, stock: 20 },
  { sku: 'DEMO-CK008', name: 'Chickuroll Family Pack', category: 'Paket', price: 55000, stock: 15 }
];

/**
 * Return exact counts of DEMO_ records across business worksheets.
 * @return {Object}
 */
function salesGetDemoCounts_() {
  var products = dbFindWhere_('Products', function (r) { return String(r.product_id || '').indexOf('DEMO_') === 0; });
  var inventory = dbFindWhere_('Inventory', function (r) { return String(r.inventory_id || '').indexOf('DEMO_') === 0; });
  var orders = dbFindWhere_('Orders', function (r) { return String(r.order_id || '').indexOf('DEMO_') === 0; });
  var items = dbFindWhere_('Order_Items', function (r) { return String(r.order_item_id || '').indexOf('DEMO_') === 0; });
  var payments = dbFindWhere_('Payments', function (r) { return String(r.payment_id || '').indexOf('DEMO_') === 0; });

  return {
    products: products.length,
    inventory: inventory.length,
    orders: orders.length,
    orderItems: items.length,
    payments: payments.length
  };
}

/**
 * Preview what demo seeding would create without mutating the database.
 * @return {Object}
 */
function salesPreviewDemoSeed_() {
  var existingProducts = dbReadAll_('Products');
  var existingSkus = {};
  for (var i = 0; i < existingProducts.length; i++) {
    existingSkus[String(existingProducts[i].sku || '').toUpperCase()] = true;
  }
  var productsToCreate = 0;
  for (var j = 0; j < DEMO_PRODUCTS_CATALOG_.length; j++) {
    if (!existingSkus[DEMO_PRODUCTS_CATALOG_[j].sku]) {
      productsToCreate++;
    }
  }
  var counts = salesGetDemoCounts_();
  var ordersToCreate = Math.max(0, 30 - counts.orders);

  return {
    targetDemoProducts: DEMO_PRODUCTS_CATALOG_.length,
    productsToCreate: productsToCreate,
    targetDemoOrders: 30,
    ordersToCreate: ordersToCreate,
    currentDemoCounts: counts
  };
}

/**
 * Idempotently seed 8 demo products and 30 representative demo transactions.
 * Uses DEMO_ prefixes, synthetic customer info, and never triggers Telegram.
 * @param {string=} actor
 * @return {Object}
 */
function salesSeedDemoData_(actor) {
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  var createdProducts = 0;
  var createdOrders = 0;

  try {
    var existingProducts = dbReadAll_('Products');
    var productBySku = {};
    for (var i = 0; i < existingProducts.length; i++) {
      productBySku[String(existingProducts[i].sku || '').toUpperCase()] = existingProducts[i];
    }

    var now = dbNowIso_();
    var newProdRows = [];
    var newInvRows = [];
    var demoProductsList = [];

    for (var p = 0; p < DEMO_PRODUCTS_CATALOG_.length; p++) {
      var spec = DEMO_PRODUCTS_CATALOG_[p];
      if (productBySku[spec.sku]) {
        demoProductsList.push(productBySku[spec.sku]);
        continue;
      }
      var prodId = 'DEMO_PRD_' + String(p + 1).padStart(3, '0');
      var prodRec = {
        product_id: prodId,
        sku: spec.sku,
        name: spec.name,
        description: '[DEMO] Menu simulasi pengembangan - ' + spec.name,
        category: spec.category,
        price: spec.price,
        stock: spec.stock,
        image_url: '',
        is_active: true,
        created_at: now,
        updated_at: now
      };
      newProdRows.push(prodRec);
      newInvRows.push({
        inventory_id: 'DEMO_INV_INIT_' + String(p + 1).padStart(3, '0'),
        product_id: prodId,
        movement_type: 'STOCK_IN',
        quantity: spec.stock,
        stock_before: 0,
        stock_after: spec.stock,
        reference_id: prodId,
        idempotency_key: 'DEMO_INIT_' + spec.sku,
        note: '[DEMO] Initial demo stock',
        created_by: actor || 'demo-seeder',
        created_at: now
      });
      demoProductsList.push(prodRec);
      createdProducts++;
    }

    if (newProdRows.length > 0) {
      dbInsertMany_('Products', newProdRows);
      dbInsertMany_('Inventory', newInvRows);
    }

    // Seed 30 representative demo orders if not already present
    var existingOrders = dbReadAll_('Orders');
    var existingDemoOrderIds = {};
    for (var eo = 0; eo < existingOrders.length; eo++) {
      if (String(existingOrders[eo].order_id || '').indexOf('DEMO_') === 0) {
        existingDemoOrderIds[existingOrders[eo].order_id] = true;
      }
    }

    var stateCombos = [
      { orderStatus: ORDER_STATUSES_.COMPLETED, paymentStatus: PAYMENT_STATUSES_.PAID },
      { orderStatus: ORDER_STATUSES_.READY, paymentStatus: PAYMENT_STATUSES_.PAID },
      { orderStatus: ORDER_STATUSES_.PROCESSING, paymentStatus: PAYMENT_STATUSES_.PAID },
      { orderStatus: ORDER_STATUSES_.CONFIRMED, paymentStatus: PAYMENT_STATUSES_.PAID },
      { orderStatus: ORDER_STATUSES_.PENDING_PAYMENT, paymentStatus: PAYMENT_STATUSES_.PENDING_VERIFICATION },
      { orderStatus: ORDER_STATUSES_.PENDING_PAYMENT, paymentStatus: PAYMENT_STATUSES_.UNPAID },
      { orderStatus: ORDER_STATUSES_.PENDING_PAYMENT, paymentStatus: PAYMENT_STATUSES_.REJECTED },
      { orderStatus: ORDER_STATUSES_.CANCELLED, paymentStatus: PAYMENT_STATUSES_.UNPAID },
      { orderStatus: ORDER_STATUSES_.EXPIRED, paymentStatus: PAYMENT_STATUSES_.UNPAID }
    ];
    var orderTypes = ['PICKUP', 'DINE_IN', 'DELIVERY'];

    var orderRows = [];
    var itemRows = [];
    var paymentRows = [];
    var ordInvRows = [];
    var baseMs = Date.now();

    for (var idx = 1; idx <= 30; idx++) {
      var ordId = 'DEMO_ORD_' + String(idx).padStart(3, '0');
      if (existingDemoOrderIds[ordId]) {
        continue;
      }
      var combo = stateCombos[(idx - 1) % stateCombos.length];
      var prod = demoProductsList[(idx - 1) % demoProductsList.length];
      var qty = ((idx - 1) % 3) + 1;
      var unitPrice = Number(prod.price) || 12000;
      var subtotal = unitPrice * qty;
      var createdIso = new Date(baseMs - (30 - idx) * 3600000).toISOString();
      var expIso = new Date(baseMs - (30 - idx) * 3600000 + 1800000).toISOString();
      var ordNum = 'DEMO-CR-' + String(idx).padStart(3, '0');
      var isPaid = combo.paymentStatus === PAYMENT_STATUSES_.PAID;
      var isReleased = combo.orderStatus === ORDER_STATUSES_.CANCELLED || combo.orderStatus === ORDER_STATUSES_.EXPIRED;

      orderRows.push({
        order_id: ordId,
        order_number: ordNum,
        lookup_token: 'demo_tok_' + String(idx).padStart(3, '0'),
        customer_name: 'Pelanggan Demo ' + String(idx).padStart(3, '0'),
        customer_phone: '08000000' + String(idx).padStart(3, '0'),
        order_type: orderTypes[(idx - 1) % orderTypes.length],
        subtotal: subtotal,
        discount: 0,
        total: subtotal,
        order_status: combo.orderStatus,
        payment_status: combo.paymentStatus,
        idempotency_key: 'DEMO_IDEMP_' + String(idx).padStart(3, '0'),
        expires_at: expIso,
        notes: '[DEMO] Transaksi simulasi',
        created_at: createdIso,
        updated_at: createdIso
      });

      itemRows.push({
        order_item_id: 'DEMO_OIT_' + String(idx).padStart(3, '0'),
        order_id: ordId,
        product_id: prod.product_id,
        product_name: prod.name,
        unit_price: unitPrice,
        quantity: qty,
        subtotal: subtotal,
        created_at: createdIso
      });

      paymentRows.push({
        payment_id: 'DEMO_PAY_' + String(idx).padStart(3, '0'),
        order_id: ordId,
        payment_method: 'QRIS',
        amount: subtotal,
        payment_status: combo.paymentStatus,
        payment_reference: combo.paymentStatus === PAYMENT_STATUSES_.UNPAID ? '' : ('DEMO-REF-' + String(idx).padStart(3, '0')),
        verification_note: isPaid ? '[DEMO] Verified' : '',
        verified_by: isPaid ? (actor || 'demo-seeder') : '',
        verified_at: isPaid ? createdIso : '',
        created_at: createdIso,
        updated_at: createdIso
      });

      var stockVal = Number(prod.stock) || 20;
      ordInvRows.push({
        inventory_id: 'DEMO_INV_RES_' + String(idx).padStart(3, '0'),
        product_id: prod.product_id,
        movement_type: 'RESERVATION',
        quantity: qty,
        stock_before: stockVal,
        stock_after: Math.max(0, stockVal - qty),
        reference_id: ordId,
        idempotency_key: 'DEMO_RES_' + String(idx).padStart(3, '0'),
        note: '[DEMO] Reservation for ' + ordNum,
        created_by: actor || 'demo-seeder',
        created_at: createdIso
      });

      if (isReleased) {
        ordInvRows.push({
          inventory_id: 'DEMO_INV_REL_' + String(idx).padStart(3, '0'),
          product_id: prod.product_id,
          movement_type: 'RELEASE',
          quantity: qty,
          stock_before: Math.max(0, stockVal - qty),
          stock_after: stockVal,
          reference_id: ordId,
          idempotency_key: 'DEMO_REL_' + String(idx).padStart(3, '0'),
          note: '[DEMO] Release for ' + ordNum,
          created_by: actor || 'demo-seeder',
          created_at: createdIso
        });
      }

      createdOrders++;
    }

    if (orderRows.length > 0) {
      dbInsertMany_('Orders', orderRows);
      dbInsertMany_('Order_Items', itemRows);
      dbInsertMany_('Payments', paymentRows);
      dbInsertMany_('Inventory', ordInvRows);
    }

    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }

  dbLog_('INFO', 'Sales', 'DEMO_DATA_SEEDED', 'DEMO', 'Created ' + createdProducts + ' demo products, ' + createdOrders + ' demo orders');
  return {
    createdProducts: createdProducts,
    createdOrders: createdOrders,
    counts: salesGetDemoCounts_()
  };
}

/**
 * Safely remove ONLY DEMO_-prefixed records while preserving all real business data.
 * @param {string} confirmToken
 * @param {string=} actor
 * @return {Object}
 */
function salesCleanupDemoData_(confirmToken, actor) {
  if (confirmToken !== 'CONFIRM_REMOVE_DEMO_DATA') {
    throw SalesError_('VALIDATION_ERROR', 'Explicit confirmation token CONFIRM_REMOVE_DEMO_DATA is required.');
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  var deleted;

  try {
    deleted = {
      payments: dbDeleteDemoRecords_('Payments', 'payment_id'),
      orderItems: dbDeleteDemoRecords_('Order_Items', 'order_item_id'),
      orders: dbDeleteDemoRecords_('Orders', 'order_id'),
      inventory: dbDeleteDemoRecords_('Inventory', 'inventory_id'),
      products: dbDeleteDemoRecords_('Products', 'product_id')
    };
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }

  var reconciliation = salesGetSystemReconciliation();
  dbLog_('INFO', 'Sales', 'DEMO_DATA_CLEANED', actor || 'admin', 'Removed demo records: ' + JSON.stringify(deleted));
  return {
    deleted: deleted,
    remainingDemoCounts: salesGetDemoCounts_(),
    reconciliation: reconciliation
  };
}
