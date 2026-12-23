/**
 * 커피 메뉴 주문 웹앱 - Google Apps Script 백엔드 (Code.gs)
 *
 * ─────────────────────────────────────────────────────────────
 * [설치 방법]
 * 1. 구글 시트를 새로 만듭니다. (예: '커피 메뉴 주문')
 * 2. 시트에서 [확장 프로그램] > [Apps Script] 를 열고, 이 코드 전체를 붙여넣습니다.
 * 3. 저장(Ctrl+S) 후 [배포] > [새 배포]
 *    - 유형 선택: 웹 앱
 *    - 실행 계정: 나
 *    - 액세스 권한: 누구나 (Anyone)
 *    로 배포합니다. (처음이면 권한 승인 창이 한 번 뜹니다.)
 * 4. 발급된 '웹 앱 URL'(https://script.google.com/macros/s/.../exec)을 복사해
 *    웹앱의 [메뉴 관리] 탭 > [구글 시트 연동] 칸에 붙여넣고 [연결 저장]을 누릅니다.
 *    (또는 웹앱 주소 뒤에 ?api=웹앱URL 을 붙여 공유해도 됩니다.)
 *
 * [시트 구조] — 처음 요청이 오면 아래 두 시트가 자동으로 만들어집니다.
 *  - '주문내역' : id | name | temp | menuId | menuName | note | createdAt
 *  - '메뉴설정' : id | name | temp | soldOut | status
 *    (status 는 E2 셀에 'open' 또는 'closed' 로 저장됩니다.)
 *  - 최초 생성 시 기본 메뉴 3개(아메리카노, 라떼, 바닐라라떼 — 모두 HOT/ICE 공통)가 들어갑니다.
 *
 * [API]
 *  - GET  ?action=state  → { ok, menus, status, orders, count, max, menuMax }
 *  - POST (본문은 JSON 문자열, Content-Type: text/plain)
 *      { action: 'addOrder',    order: { id, name, temp, menuId, menuName, note, createdAt } }
 *      { action: 'deleteOrder', id }
 *      { action: 'setStatus',   status: 'open' | 'closed' }
 *      { action: 'saveMenus',   menus: [{ id, name, temp, soldOut }, ...] }
 *      { action: 'resetOrders' }
 *    → 성공 { ok: true, ... } / 실패 { ok: false, error: '...' }
 *
 * 동시 신청 충돌은 LockService.getScriptLock() 으로 막고, 100명 정원을 넘으면 에러 JSON을 돌려줍니다.
 */

var SHEET_ORDERS = '주문내역';
var SHEET_MENUS = '메뉴설정';
var MAX_ORDERS = 100;
var MAX_MENUS = 20;
// 시트에서 '확장 프로그램 > Apps Script'로 연 경우에는 비워 두세요.
// 독립형 스크립트로 만들었다면 구글 시트 주소의 ID 부분을 여기에 넣습니다.
var SPREADSHEET_ID = '';
var ORDER_HEADERS = ['id', 'name', 'temp', 'menuId', 'menuName', 'note', 'createdAt'];
var MENU_HEADERS = ['id', 'name', 'temp', 'soldOut', 'status'];
var DEFAULT_MENUS = [
  ['m_americano', '아메리카노', 'both'],
  ['m_latte', '라떼', 'both'],
  ['m_vanilla_latte', '바닐라라떼', 'both']
];

/* ---------- 웹 요청 진입점 ---------- */

function doGet(e) {
  try {
    var action = (e && e.parameter && e.parameter.action) || 'state';
    if (action === 'ping') return jsonOk_({ ok: true, pong: true });
    if (action !== 'state') return jsonError_('알 수 없는 요청이에요: ' + action);
    return withLock_(function () {
      var menuSheet = getMenuSheet_();
      var orderSheet = getOrderSheet_();
      var menus = readMenus_(menuSheet);
      var status = readStatus_(menuSheet);
      var orders = readOrders_(orderSheet);
      return jsonOk_({
        ok: true,
        menus: menus,
        status: status,
        orders: orders,
        count: orders.length,
        max: MAX_ORDERS,
        menuMax: MAX_MENUS
      });
    });
  } catch (err) {
    return jsonError_('처리 중 오류가 났어요: ' + errMessage_(err));
  }
}

function doPost(e) {
  try {
    var body = {};
    if (e && e.postData && e.postData.contents) {
      body = JSON.parse(e.postData.contents);
    }
    var action = body && body.action;
    if (!action) return jsonError_('요청 내용이 비어 있어요.');
    return withLock_(function () {
      if (action === 'addOrder') return actionAddOrder_(body);
      if (action === 'deleteOrder') return actionDeleteOrder_(body);
      if (action === 'setStatus') return actionSetStatus_(body);
      if (action === 'saveMenus') return actionSaveMenus_(body);
      if (action === 'resetOrders') return actionResetOrders_(body);
      return jsonError_('알 수 없는 요청이에요: ' + action);
    });
  } catch (err) {
    return jsonError_('처리 중 오류가 났어요: ' + errMessage_(err));
  }
}

/* ---------- 동작별 처리 ---------- */

function actionAddOrder_(body) {
  var order = (body && body.order) || {};
  var name = cleanText_(order.name, 20);
  var temp = String(order.temp || '').toUpperCase();
  if (temp !== 'HOT' && temp !== 'ICE') temp = '';
  var note = cleanText_(order.note, 60);
  var menuId = cleanText_(order.menuId, 60);

  if (!name) return jsonError_('신청자 이름을 입력해주세요.');
  if (!temp) return jsonError_('HOT 또는 ICE를 먼저 선택해주세요.');
  if (!menuId) return jsonError_('메뉴를 선택해주세요.');

  var menuSheet = getMenuSheet_();
  var menus = readMenus_(menuSheet);
  var menu = null;
  for (var i = 0; i < menus.length; i++) {
    if (menus[i].id === menuId) { menu = menus[i]; break; }
  }
  if (!menu) return jsonError_('선택한 메뉴를 찾을 수 없어요. 다시 선택해주세요.');
  if (menu.soldOut) return jsonError_('선택한 메뉴가 품절되었어요. 다른 메뉴를 선택해주세요.');
  var want = temp === 'HOT' ? 'hot' : 'ice';
  if (menu.temp !== want && menu.temp !== 'both') return jsonError_('선택한 온도에는 이 메뉴를 주문할 수 없어요. 다시 선택해주세요.');
  if (readStatus_(menuSheet) === 'closed') return jsonError_('지금은 주문을 받지 않아요.');

  var orderSheet = getOrderSheet_();
  var existing = readOrders_(orderSheet);
  var used = {};
  var sameId = null;
  for (var j = 0; j < existing.length; j++) {
    used[existing[j].id] = true;
    if (existing[j].id === cleanText_(order.id, 60)) sameId = existing[j];
  }

  // 같은 id로 다시 들어온 요청(재시도)은 중복 저장하지 않고 기존 주문을 돌려줍니다.
  if (sameId) {
    if (sameId.name === name && sameId.temp === temp && sameId.menuId === menuId) {
      return jsonOk_({ ok: true, order: sameId, duplicate: true });
    }
  }

  if (existing.length >= MAX_ORDERS) return jsonError_('100명 정원이 모두 찼어요.');

  var id = cleanText_(order.id, 60);
  if (!id || used[id]) id = newOrderId_(used);
  while (used[id]) id = newOrderId_(used);

  var createdAt = toMillis_(order.createdAt);
  if (!createdAt) createdAt = new Date().getTime();

  orderSheet.appendRow([id, name, temp, menuId, menu.name, note, createdAt]);
  return jsonOk_({
    ok: true,
    order: {
      id: id,
      name: name,
      temp: temp,
      menuId: menuId,
      menuName: menu.name,
      note: note,
      createdAt: createdAt
    }
  });
}

function actionDeleteOrder_(body) {
  var id = cleanText_(body && body.id, 80);
  if (!id) return jsonError_('삭제할 주문 id가 없어요.');
  var sh = getOrderSheet_();
  var last = sh.getLastRow();
  if (last < 2) return jsonOk_({ ok: true, removed: false });
  var values = sh.getRange(2, 1, last - 1, 1).getValues();
  for (var i = 0; i < values.length; i++) {
    if (cleanText_(values[i][0], 80) === id) {
      sh.deleteRow(i + 2);
      return jsonOk_({ ok: true, removed: true });
    }
  }
  return jsonOk_({ ok: true, removed: false });
}

function actionSetStatus_(body) {
  var status = String((body && body.status) || '').toLowerCase();
  if (status !== 'open' && status !== 'closed') return jsonError_('상태 값이 올바르지 않아요.');
  var sh = getMenuSheet_();
  sh.getRange(2, 5).setValue(status);
  return jsonOk_({ ok: true, status: status });
}

function actionSaveMenus_(body) {
  var list = body && body.menus;
  if (!Array.isArray(list)) return jsonError_('메뉴 목록이 올바르지 않아요.');
  if (list.length > MAX_MENUS) return jsonError_('메뉴는 최대 ' + MAX_MENUS + '개까지 등록할 수 있어요.');

  var sh = getMenuSheet_();
  var status = readStatus_(sh);
  var out = [];
  var ids = {};
  var names = {};
  for (var i = 0; i < list.length; i++) {
    var m = list[i] || {};
    var name = cleanText_(m.name, 24);
    if (!name) return jsonError_('메뉴 이름을 입력해주세요.');
    var nameKey = name.toLowerCase();
    if (names[nameKey]) return jsonError_('같은 이름의 메뉴가 이미 있어요: ' + name);
    names[nameKey] = true;
    var temp = String(m.temp || '').toLowerCase();
    if (temp !== 'hot' && temp !== 'ice' && temp !== 'both') temp = 'both';
    var id = cleanText_(m.id, 60);
    if (!id || ids[id]) id = newMenuId_(ids);
    ids[id] = true;
    out.push({ id: id, name: name, temp: temp, soldOut: m.soldOut === true });
  }

  var last = sh.getLastRow();
  if (last >= 2) sh.getRange(2, 1, last - 1, 4).clearContent();
  if (out.length > 0) {
    var rows = [];
    for (var r = 0; r < out.length; r++) {
      rows.push([out[r].id, out[r].name, out[r].temp, out[r].soldOut]);
    }
    sh.getRange(2, 1, rows.length, 4).setValues(rows);
  }
  sh.getRange(2, 5).setValue(status);
  return jsonOk_({ ok: true, menus: out });
}

function actionResetOrders_() {
  var sh = getOrderSheet_();
  var last = sh.getLastRow();
  if (last >= 2) sh.getRange(2, 1, last - 1, ORDER_HEADERS.length).clearContent();
  return jsonOk_({ ok: true });
}

/* ---------- 잠금 / 응답 ---------- */

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  var acquired = false;
  try {
    acquired = lock.tryLock(25000);
  } catch (e) {
    acquired = false;
  }
  if (!acquired) {
    return jsonError_('지금 요청이 몰려 처리하지 못했어요. 잠시 후 다시 시도해 주세요.');
  }
  try {
    return fn();
  } finally {
    try { lock.releaseLock(); } catch (e2) {}
  }
}

function jsonOk_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function jsonError_(message) {
  return jsonOk_({ ok: false, error: message });
}

function errMessage_(err) {
  if (!err) return '알 수 없는 오류';
  return err.message ? String(err.message) : String(err);
}

/* ---------- 시트 생성 / 읽기 ---------- */

function getSpreadsheet_() {
  var ss = null;
  try { ss = SpreadsheetApp.getActiveSpreadsheet(); } catch (e) { ss = null; }
  if (!ss && SPREADSHEET_ID) ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  if (!ss) throw new Error('구글 시트에서 확장 프로그램 > Apps Script로 열거나 SPREADSHEET_ID를 설정해 주세요.');
  return ss;
}

function getOrderSheet_() {
  var ss = getSpreadsheet_();
  var sh = ss.getSheetByName(SHEET_ORDERS);
  if (!sh) {
    sh = ss.insertSheet(SHEET_ORDERS);
  }
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, ORDER_HEADERS.length).setValues([ORDER_HEADERS]);
    sh.setFrozenRows(1);
  }
  return sh;
}

function getMenuSheet_() {
  var ss = getSpreadsheet_();
  var sh = ss.getSheetByName(SHEET_MENUS);
  if (!sh) {
    sh = ss.insertSheet(SHEET_MENUS);
  }
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, MENU_HEADERS.length).setValues([MENU_HEADERS]);
    sh.setFrozenRows(1);
    seedDefaultMenus_(sh);
  }
  return sh;
}

function seedDefaultMenus_(sh) {
  var rows = [];
  for (var i = 0; i < DEFAULT_MENUS.length; i++) {
    rows.push([DEFAULT_MENUS[i][0], DEFAULT_MENUS[i][1], DEFAULT_MENUS[i][2], false]);
  }
  sh.getRange(2, 1, rows.length, 4).setValues(rows);
  sh.getRange(2, 5).setValue('open');
}

function readMenus_(sh) {
  var last = sh.getLastRow();
  if (last < 2) return [];
  var values = sh.getRange(2, 1, last - 1, 4).getValues();
  var out = [];
  var seen = {};
  for (var i = 0; i < values.length; i++) {
    var name = cleanText_(values[i][1], 24);
    if (!name) continue;
    var id = cleanText_(values[i][0], 60);
    if (!id || seen[id]) {
      var base = 'm_row_' + (i + 2);
      id = base;
      var suffix = 1;
      while (seen[id]) { id = base + '_' + suffix; suffix++; }
    }
    seen[id] = true;
    var temp = String(values[i][2] || '').toLowerCase();
    if (temp !== 'hot' && temp !== 'ice' && temp !== 'both') temp = 'both';
    var soldRaw = values[i][3];
    var soldOut = soldRaw === true || String(soldRaw).toUpperCase() === 'TRUE' || soldRaw === 1;
    out.push({ id: id, name: name, temp: temp, soldOut: soldOut });
    if (out.length >= MAX_MENUS) break;
  }
  return out;
}

function readStatus_(sh) {
  var v = String(sh.getRange(2, 5).getValue() || '').toLowerCase();
  return v === 'closed' ? 'closed' : 'open';
}

function readOrders_(sh) {
  var last = sh.getLastRow();
  if (last < 2) return [];
  var values = sh.getRange(2, 1, last - 1, 7).getValues();
  var out = [];
  for (var i = 0; i < values.length; i++) {
    var row = values[i];
    var id = cleanText_(row[0], 80);
    var name = cleanText_(row[1], 20);
    var temp = String(row[2] || '').toUpperCase();
    var menuName = cleanText_(row[4], 30);
    if (!id || !name || !menuName) continue;
    if (temp !== 'HOT' && temp !== 'ICE') continue;
    out.push({
      id: id,
      name: name,
      temp: temp,
      menuId: cleanText_(row[3], 60),
      menuName: menuName,
      note: cleanText_(row[5], 60),
      createdAt: toMillis_(row[6])
    });
  }
  out.sort(function (a, b) { return a.createdAt - b.createdAt; });
  return out;
}

/* ---------- 작은 도우미 ---------- */

function cleanText_(value, max) {
  if (value === null || value === undefined) return '';
  var text = String(value).replace(/\s+/g, ' ').trim();
  if (typeof max === 'number' && text.length > max) text = text.slice(0, max).trim();
  return text;
}

function toMillis_(v) {
  if (v instanceof Date) return v.getTime();
  var n = Number(v);
  return (isFinite(n) && n > 0) ? n : 0;
}

function newOrderId_(used) {
  var id = 'srv_' + Utilities.getUuid().replace(/-/g, '').slice(0, 12);
  while (used && used[id]) id = 'srv_' + Utilities.getUuid().replace(/-/g, '').slice(0, 12);
  return id;
}

function newMenuId_(used) {
  var id = 'm_' + Utilities.getUuid().replace(/-/g, '').slice(0, 10);
  while (used && used[id]) id = 'm_' + Utilities.getUuid().replace(/-/g, '').slice(0, 10);
  return id;
}
