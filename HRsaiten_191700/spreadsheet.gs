/**
 * ハッピーリング採点チャレンジ → スプレッドシート
 *
 * 「記録」シート: 1杯1行。お客さんが「採点結果を見る」を押した一杯(entries)の
 *   日時・端末・写真・一言・点数 と、重複を防ぐための ID が入ります(ランキングに記録しなくても入ります)。
 *   その人がランキングに記録すると、private(記録の控え)から、同じ行にニックネームが入ります。
 *   ニックネームが空の行は「採点したけれど記録しなかった一杯」です。
 * 写真はセルの中に入れるので、Firebase から消えたあともシートに残ります。
 * 写真は Google ドライブのフォルダにも元の大きさで保存し、シートにリンクを入れます。
 * 「アクセス」シート: QR読み込み・はじめる・撮影・採点・記録 の段階ごとに、日時・端末・端末ID を1行ずつ。
 * 「離脱率」シート: 日ごとに、どこまで進んだかの人数と割合。
 * シートに書き写した entries・private・events は、Firebase から消します(シートには残ります)。
 * あわせて、期限が過ぎた記録と写真(scores・thumbs・photos・events)を Firebase から消します。
 * 鍵やパスワードは使いません。Firebase プロジェクトのメンバー(オーナー・編集者)の Google アカウントで動かすだけで読めます。
 * (ページを開いたお客さんからは、これまでどおり entries・private・events は読めません)
 */
const PROJECT_ID = 'nagonomise-happyring'; // Firebase の「プロジェクトの設定」にある「プロジェクト ID」
const SHEET_NAME = '記録';
const HEADER = ['日時', '端末', '写真', '一言', 'ニックネーム', '点数', 'ID'];
const PHOTO_COL = 3, NAME_COL = 5, ID_COL = 7, DRIVE_COL = 8;
const DRIVE_FOLDER = 'なごのみせ ハッピーリング写真'; // 写真を保存するドライブのフォルダ名

// 何人が、どこまで進んだか(離脱率)
const EV_SHEET = 'アクセス';            // 1件ずつの記録(集計のもと)
const EV_HEADER = ['日付', '日時', '段階', '端末', '端末ID']; // 端末ID はスマホごとの匿名の番号(人数を数えるため)
const SUM_SHEET = '離脱率';             // 日ごとの人数と割合
const STEPS = [                        // ページから届く段階と、シートでの呼び名(この順に進む)
  ['open', 'QR読み込み'], ['start', 'はじめる'], ['photo', '撮影'], ['score', '採点'], ['save', '記録'],
];

/** 最初に1回だけ実行: 見出しを作り、5分ごとに取り込み・1時間ごとにお掃除するようにする */
function setup() {
  sheet_();
  ScriptApp.getProjectTriggers()
    .filter(t => ['importRecords', 'hourly', 'cleanup'].includes(t.getHandlerFunction()))
    .forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('importRecords').timeBased().everyMinutes(5).create();
  ScriptApp.newTrigger('cleanup').timeBased().everyHours(1).create();
  importRecords();
  cleanup();
}

/** 前の版の自動実行(1時間ごと)が残っていても動くように残しておく */
function hourly() {
  importRecords();
  cleanup();
}

/** 採点した一杯・ランキングの名前・アクセスを取り込む(5分ごとに自動。手で実行してもOK) */
function importRecords() {
  // 自動の取り込みと手での実行が重なっても、同じ記録を2回書かないように順番待ちする
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return;
  try {
    importEntries_();   // 先に「採点結果を見た一杯」の行を作り
    importRecords_();   // そのあとランキングに記録した人の名前を、同じ行に入れる
    importEvents_();    // アクセスと離脱率
  } finally { lock.releaseLock(); }
}

/** 採点結果を見た一杯(entries)を、1杯1行で取り込み、シートに入った分を Firebase から消す */
function importEntries_() {
  const sh = sheet_();
  const last = sh.getLastRow();
  const ids = new Set(last > 1 ? sh.getRange(2, ID_COL, last - 1, 1).getValues().map(r => String(r[0])) : []);
  const fresh = Date.now() - 60000; // 写真と一緒に届くが、念のため1分たっていない分は次回に回す
  let added = 0;
  for (let page = 0; page < 20; page++) {
    const all = request_('documents:runQuery', {
      structuredQuery: {
        from: [{ collectionId: 'entries' }],
        orderBy: [{ field: { fieldPath: 'createdAt' }, direction: 'ASCENDING' }],
        limit: 300,
      },
    }).filter(r => r.document).map(r => r.document);
    const cut = all.findIndex(doc => Number(val_((doc.fields || {}).createdAt) || 0) > fresh);
    const docs = cut < 0 ? all : all.slice(0, cut);
    const rows = [], photos = [];
    docs.forEach(doc => {
      const id = doc.name.split('/').pop();
      if (ids.has(id)) return;
      ids.add(id);
      const f = doc.fields || {};
      const at = Number(val_(f.createdAt) || 0);
      rows.push([at ? new Date(at) : '', val_(f.device) || '-', '', val_(f.memo) || '', '', Number(val_(f.score) || 0), id]);
      photos.push(photo_(id));
    });
    if (rows.length) {
      const top = sh.getLastRow() + 1;
      sh.getRange(top, 1, rows.length, HEADER.length).setValues(rows);
      sh.setRowHeights(top, rows.length, 110);
      putPhotos_(sh, top, photos, rows);
      added += rows.length;
    }
    // シートに書けたのを確かめてから、Firebase から消す
    SpreadsheetApp.flush();
    if (docs.length) request_('documents:commit', { writes: docs.map(doc => ({ delete: doc.name })) });
    if (cut >= 0 || all.length < 300) break;
  }
  console.log('採点した一杯を ' + added + ' 件追加しました');
}

/** 写真をセルに入れ、ドライブにも保存してリンクを入れる(1枚うまくいかなくても、ほかの行は残す) */
function putPhotos_(sh, top, photos, rows) {
  photos.forEach((img, i) => {
    if (!img) { sh.getRange(top + i, PHOTO_COL).setValue('-'); return; }
    try {
      sh.getRange(top + i, PHOTO_COL).setValue(SpreadsheetApp.newCellImage().setSourceUrl(img).setAltTextTitle(rows[i][3] || rows[i][4] || '写真').build());
    } catch (e) {
      sh.getRange(top + i, PHOTO_COL).setValue('(写真を入れられませんでした)');
    }
    try {
      const url = saveToDrive_(img, rows[i][0], rows[i][4], rows[i][6]);
      sh.getRange(top + i, DRIVE_COL).setFormula('=HYPERLINK("' + url + '","写真を開く")');
    } catch (e) {
      sh.getRange(top + i, DRIVE_COL).setValue('(ドライブに保存できませんでした)');
    }
  });
}

/**
 * ランキングに記録した人(private)を取り込み、シートに入った分を Firebase の private から消す。
 * 採点結果のときにできた行があれば、その行にニックネームと点数を入れる。
 * 行がなければ(前の版のページからの記録など)、これまでどおり新しい行として足す。
 */
function importRecords_() {
  const sh = sheet_();
  const last = sh.getLastRow();
  const idList = last > 1 ? sh.getRange(2, ID_COL, last - 1, 1).getValues().map(r => String(r[0])) : [];
  const rowOf = new Map(idList.map((id, i) => [id, i + 2])); // ID → 行番号
  const ids = new Set(idList);
  const fresh = Date.now() - 60000; // 写真は記録の数秒あとに届くので、1分たっていない記録は次回に回す
  let since = Number(PropertiesService.getScriptProperties().getProperty('since') || 0);
  let added = 0, named = 0, removed = 0;

  for (let page = 0; page < 20; page++) {
    const all = query_(since);
    const cut = all.findIndex(doc => Number(val_((doc.fields || {}).createdAt) || 0) > fresh);
    const docs = cut < 0 ? all : all.slice(0, cut);
    const rows = [], photos = [];
    docs.forEach(doc => {
      const id = doc.name.split('/').pop();
      const f = doc.fields || {};
      const at = Number(val_(f.createdAt) || 0);
      if (at > since) since = at;
      if (rowOf.has(id)) { // 採点結果のときに入った行へ、ニックネームと点数を入れる
        sh.getRange(rowOf.get(id), NAME_COL, 1, 2).setValues([[val_(f.name) || '', Number(val_(f.score) || 0)]]);
        named++;
        return;
      }
      if (ids.has(id)) return;
      ids.add(id);
      rows.push([
        at ? new Date(at) : '',
        val_(f.device) || '-',
        '',
        val_(f.memo) || '',
        val_(f.name) || '',
        Number(val_(f.score) || 0),
        id,
      ]);
      photos.push(photo_(id));
    });
    if (rows.length) {
      const top = sh.getLastRow() + 1;
      sh.getRange(top, 1, rows.length, HEADER.length).setValues(rows);
      sh.setRowHeights(top, rows.length, 110);
      putPhotos_(sh, top, photos, rows);
      rows.forEach((r, i) => rowOf.set(String(r[6]), top + i));
      added += rows.length;
    }
    // シートに書けたのを確かめてから、Firebase の控えを消す
    SpreadsheetApp.flush();
    const names = docs.map(doc => doc.name).filter(name => ids.has(name.split('/').pop()));
    if (names.length) {
      request_('documents:commit', { writes: names.map(name => ({ delete: name })) });
      removed += names.length;
    }
    if (cut >= 0 || all.length < 300) break;
  }
  // 同じ瞬間の記録を取りこぼさないよう、少しだけ戻して次回に重ねて読む(ID で重複は防ぐ)
  PropertiesService.getScriptProperties().setProperty('since', String(Math.max(0, since - 60000)));
  console.log(named + ' 件に名前を入れ、' + added + ' 件を追加し、' + removed + ' 件を Firebase の private から消しました');
}

/**
 * QR読み込み・はじめる・撮影・採点・記録 を「アクセス」シートに取り込み、「離脱率」シートを作り直す。
 * 人数は「その日(朝5時で切り替え)に、そこまで進んだスマホの台数」。同じスマホが何度開いても1人と数える
 */
function importEvents_() {
  const sh = evSheet_();
  const label = Object.fromEntries(STEPS);
  let added = 0;
  for (let page = 0; page < 30; page++) {
    const docs = request_('documents:runQuery', {
      structuredQuery: {
        from: [{ collectionId: 'events' }],
        orderBy: [{ field: { fieldPath: 'at' }, direction: 'ASCENDING' }],
        limit: 300,
      },
    }).filter(r => r.document).map(r => r.document);
    if (!docs.length) break;
    const rows = docs.map(doc => {
      const f = doc.fields || {};
      const at = Number(val_(f.at) || 0);
      return [val_(f.day) || '', at ? new Date(at) : '', label[val_(f.step)] || val_(f.step) || '', val_(f.device) || '-', val_(f.uid) || ''];
    });
    sh.getRange(sh.getLastRow() + 1, 1, rows.length, EV_HEADER.length).setValues(rows);
    // シートに書けたのを確かめてから、Firebase から消す(人数はスマホごとに数えるので、万一二重に入っても数は変わらない)
    SpreadsheetApp.flush();
    request_('documents:commit', { writes: docs.map(doc => ({ delete: doc.name })) });
    added += rows.length;
    if (docs.length < 300) break;
  }
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (added || !ss.getSheetByName(SUM_SHEET)) summarize_();
  console.log('アクセスを ' + added + ' 件取り込みました');
}

/** 「アクセス」シートから、日ごとの人数と割合を「離脱率」シートに書く(手で実行してもOK) */
function summarize_() {
  const ev = evSheet_();
  const n = ev.getLastRow() - 1;
  const byDay = {}; // 日付 → 段階 → スマホの集まり
  if (n > 0) {
    ev.getRange(2, 1, n, EV_HEADER.length).getDisplayValues().forEach(([day, , step, , uid]) => {
      if (!day || !uid) return;
      ((byDay[day] = byDay[day] || {})[step] = byDay[day][step] || new Set()).add(uid);
    });
  }
  const names = STEPS.map(s => s[1]);
  const days = Object.keys(byDay).sort().reverse();
  const rows = days.map(day => [day].concat(names.map(s => byDay[day][s] ? byDay[day][s].size : 0)));
  const total = ['合計'].concat(names.map((_, i) => rows.reduce((a, r) => a + r[i + 1], 0)));
  const withRate = r => {
    const open = r[1];
    const rate = x => open ? x / open : '';
    return r.concat([rate(r[4]), rate(r[5]), open ? 1 - r[5] / open : '']); // 採点まで・記録まで・離脱率
  };
  const head = ['日付'].concat(names.map(s => s + '(人)'), ['採点まで', '記録まで', '離脱率']);
  const body = [withRate(total)].concat(rows.map(withRate));

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(SUM_SHEET) || ss.insertSheet(SUM_SHEET);
  sh.clearContents();
  sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold');
  sh.getRange(2, 1, body.length, head.length).setValues(body);
  sh.getRange(2, 1, 1, head.length).setFontWeight('bold').setBackground('#FFF2CC');
  sh.getRange(2, names.length + 2, body.length, 3).setNumberFormat('0.0%');
  sh.setFrozenRows(2);
  sh.getRange(body.length + 3, 1, 2, 1).setValues([
    ['※ 人数は、その日(朝5時で切り替え)にそこまで進んだスマホの台数。合計は日ごとの人数を足したもの'],
    ['※ 採点まで・記録まで は「QR読み込み」の人のうち何%か。離脱率 = 記録しなかった人の割合'],
  ]);
}

function evSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(EV_SHEET);
  if (!sh) sh = ss.insertSheet(EV_SHEET);
  if (sh.getLastRow() === 0) {
    sh.appendRow(EV_HEADER);
    sh.setFrozenRows(1);
    sh.getRange('A:A').setNumberFormat('@'); // 日付は「2026-12-02」の文字のまま
    sh.getRange('B:B').setNumberFormat('yyyy/mm/dd hh:mm:ss');
    sh.setColumnWidth(4, 200);
  }
  return sh;
}

/** 期限が過ぎた記録・写真を消す(手で実行してもOK)。シートは消さない */
function cleanup() {
  const now = new Date().toISOString();
  let removed = 0;
  ['thumbs', 'photos', 'scores', 'events'].forEach(col => {
    for (let page = 0; page < 20; page++) {
      const names = request_('documents:runQuery', {
        structuredQuery: {
          from: [{ collectionId: col }],
          select: { fields: [{ fieldPath: '__name__' }] }, // 写真の中身は読まない(軽く速く)
          where: { fieldFilter: { field: { fieldPath: 'expireAt' }, op: 'LESS_THAN', value: { timestampValue: now } } },
          limit: 300,
        },
      }).filter(r => r.document).map(r => r.document.name);
      if (!names.length) break;
      request_('documents:commit', { writes: names.map(name => ({ delete: name })) });
      removed += names.length;
      if (names.length < 300) break;
    }
  });
  console.log(removed + ' 件を Firebase から消しました');
}

/** 読み込みの位置を最初に戻す(Firebase に残っている private だけが読み直される。消した分はシートにしか残っていない) */
function resetImport() {
  PropertiesService.getScriptProperties().deleteProperty('since');
}

function query_(since) {
  return request_('documents:runQuery', {
    structuredQuery: {
      from: [{ collectionId: 'private' }],
      where: { fieldFilter: { field: { fieldPath: 'createdAt' }, op: 'GREATER_THAN_OR_EQUAL', value: { integerValue: String(since) } } },
      orderBy: [{ field: { fieldPath: 'createdAt' }, direction: 'ASCENDING' }],
      limit: 300,
    },
  }).filter(r => r.document).map(r => r.document);
}

/** 写真をドライブのフォルダに保存して、そのリンクを返す。ファイル名は「日時_ニックネーム_ID.jpg」(採点のときはニックネームなし) */
function saveToDrive_(img, at, name, id) {
  const when = at ? Utilities.formatDate(at, 'Asia/Tokyo', 'yyyy-MM-dd_HHmm') : '';
  const safe = String(name || '').replace(/[\\/:*?"<>|]/g, '').slice(0, 12);
  const bytes = Utilities.base64Decode(img.split(',')[1]);
  // Drive の API に、写真の中身とファイル名をいっしょに送る(DriveApp だと中身が空になることがあったため)
  const b = 'happyring' + Date.now();
  const meta = JSON.stringify({ name: when + '_' + safe + '_' + id + '.jpg', mimeType: 'image/jpeg', parents: [folder_().getId()] });
  const payload = Utilities.newBlob('--' + b + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + meta +
    '\r\n--' + b + '\r\nContent-Type: image/jpeg\r\n\r\n').getBytes()
    .concat(bytes, Utilities.newBlob('\r\n--' + b + '--\r\n').getBytes());
  const res = UrlFetchApp.fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,size', {
    method: 'post',
    contentType: 'multipart/related; boundary=' + b,
    payload,
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() !== 200) throw new Error('ドライブに保存できません: ' + res.getContentText());
  const file = JSON.parse(res.getContentText());
  if (!Number(file.size)) throw new Error('ドライブの写真が空でした');
  return 'https://drive.google.com/file/d/' + file.id + '/view';
}

/** 写真を入れるドライブのフォルダ(なければ作る) */
function folder_() {
  const props = PropertiesService.getScriptProperties();
  let folder = null;
  try { folder = DriveApp.getFolderById(props.getProperty('folder')); } catch (e) {}
  if (!folder || folder.isTrashed()) {
    folder = DriveApp.createFolder(DRIVE_FOLDER);
    props.setProperty('folder', folder.getId());
  }
  return folder;
}

/**
 * ドライブの写真を入れ直す(手で実行する)。
 * 「ドライブ」の列が空か、中身が空(0 バイト)の写真の行を、Firebase に写真が残っていれば保存し直す。
 * 空の写真ファイルはゴミ箱に移す。Firebase から消えた写真(翌朝5時以降)は入れ直せない。
 */
function redoDrivePhotos() {
  const folder = folder_();
  const empty = folder.getFiles(); let trashed = 0;
  while (empty.hasNext()) { const f = empty.next(); if (f.getSize() === 0) { f.setTrashed(true); trashed++; } }
  const sh = sheet_(), last = sh.getLastRow(); let fixed = 0;
  if (last < 2) return;
  const vals = sh.getRange(2, 1, last - 1, DRIVE_COL).getValues();
  const links = sh.getRange(2, DRIVE_COL, last - 1, 1).getFormulas();
  vals.forEach((v, i) => {
    const id = String(v[ID_COL - 1] || ''), link = links[i][0];
    if (!id || (link && !trashedLink_(link))) return;
    const img = photo_(id);
    if (!img) return;
    const url = saveToDrive_(img, v[0] instanceof Date ? v[0] : null, v[4], id);
    sh.getRange(i + 2, DRIVE_COL).setFormula('=HYPERLINK("' + url + '","写真を開く")');
    fixed++;
  });
  console.log('空の写真 ' + trashed + ' 件をゴミ箱へ移し、' + fixed + ' 件を保存し直しました');
}

/** リンク先のファイルがゴミ箱に入っているか(中身が空だったもの) */
function trashedLink_(link) {
  const m = String(link).match(/\/d\/([\w-]+)|id=([\w-]+)/);
  if (!m) return true;
  try { return DriveApp.getFileById(m[1] || m[2]).isTrashed(); } catch (e) { return true; }
}

/** お店用の写真(なければランキングの小さい写真)を data URL で返す。どちらもなければ null */
function photo_(id) {
  for (const col of ['photos', 'thumbs']) {
    const res = UrlFetchApp.fetch('https://firestore.googleapis.com/v1/projects/' + PROJECT_ID +
      '/databases/(default)/documents/' + col + '/' + id + '?mask.fieldPaths=img', {
      headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'x-goog-user-project': PROJECT_ID },
      muteHttpExceptions: true,
    });
    if (res.getResponseCode() !== 200) continue;
    const img = val_((JSON.parse(res.getContentText()).fields || {}).img);
    if (img && /^data:image\/jpeg;base64,/.test(img)) return img;
  }
  return null;
}

function request_(method, body) {
  const url = 'https://firestore.googleapis.com/v1/projects/' + PROJECT_ID +
    '/databases/(default)/' + method;
  const res = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify(body),
    headers: {
      Authorization: 'Bearer ' + ScriptApp.getOAuthToken(),
      'x-goog-user-project': PROJECT_ID,
    },
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() !== 200) throw new Error('Firebase の読み書きに失敗: ' + res.getContentText());
  return JSON.parse(res.getContentText());
}

function val_(v) {
  if (!v) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return v.integerValue;
  if ('doubleValue' in v) return v.doubleValue;
  return null;
}

function sheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(SHEET_NAME);
  if (!sh) sh = ss.insertSheet(SHEET_NAME);
  if (sh.getLastRow() === 0) {
    sh.appendRow(HEADER);
    sh.setFrozenRows(1);
    sh.getRange('A:A').setNumberFormat('yyyy/mm/dd hh:mm');
    sh.setColumnWidth(2, 180);
    sh.setColumnWidth(PHOTO_COL, 110);
    sh.setColumnWidth(4, 200);
  }
  if (sh.getRange(1, DRIVE_COL).getValue() === '') sh.getRange(1, DRIVE_COL).setValue('ドライブ');
  return sh;
}
