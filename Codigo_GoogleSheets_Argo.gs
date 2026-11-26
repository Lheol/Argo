/**
 * ============================================================================
 * FIAT ARGO 2024/25 VERMELHO — BACKEND SEGURO NO GOOGLE PLANILHAS
 * Planilha vinculada: https://docs.google.com/spreadsheets/d/1Kcr9P4MVfkSew6Ol66Jd-yzMuyUcyCI3tqW4kXYXimw/edit
 * ============================================================================
 * COMO FUNCIONA O CONTROLE DE ACESSO EXCLUSIVO NA PLANILHA:
 * 1. Ao rodar `prepararAbas` (ou no primeiro acesso), o script cria 4 abas na sua planilha:
 *    - `Usuarios` (Controle exclusivo de quem pode entrar no sistema)
 *    - `Abastecimentos` (Todos os abastecimentos do Argo 2024/25 Vermelho)
 *    - `Manutencao_Pecas` (Todas as peças trocadas, mão de obra, mecânico e onde comprou)
 *    - `Log_Acessos` (Auditoria de data/hora de cada login e sincronização)
 *
 * 2. COMO VOCÊ LIBERA OU BLOQUEIA UM ACESSO (SÓ VOCÊ TEM ACESSO À PLANILHA):
 *    - Na aba `Usuarios` da sua planilha, você tem as colunas:
 *      [A] Usuario / Email  |  [B] Senha (ou Hash)  |  [C] Liberado (SIM/NAO)  |  [D] Perfil
 *    - Você pode cadastrar/alterar pelo menu superior da planilha:
 *      `🔒 Argo Segurança` -> `Criar / Alterar Usuário e Senha`
 *      OU digitar direto na linha da aba `Usuarios` (ex: seu e-mail na coluna A, sua senha na
 *      coluna B e `SIM` na coluna C). Assim que você fizer o login, o script criptografa
 *      automaticamente a senha da coluna B em SHA-256 com Salt para ela nunca ficar exposta!
 *    - Para bloquear qualquer pessoa na hora, basta mudar a coluna C (`Liberado`) para `NAO`.
 * ============================================================================
 */

const SPREADSHEET_ID = "1Kcr9P4MVfkSew6Ol66Jd-yzMuyUcyCI3tqW4kXYXimw";
const SHEET_USERS = "Usuarios";
const SHEET_FUEL = "Abastecimentos";
const SHEET_MAINT = "Manutencao_Pecas";
const SHEET_LOG = "Log_Acessos";

const MAX_FAILS = 5;
const LOCK_MINUTES = 15;
const TOKEN_TTL_SHORT_MS = 12 * 60 * 60 * 1000;        // 12 horas
const TOKEN_TTL_REMEMBER_MS = 30 * 24 * 60 * 60 * 1000; // 30 dias
const MAX_RECORDS = 5000;

const USER_HEADERS = [
  "Usuario / Email",
  "Senha (Criptografada automaticamente no login)",
  "Liberado (SIM ou NAO)",
  "Perfil (DONO / MOTORISTA)",
  "Criado Em",
  "Ultimo Login",
  "Tentativas Erradas",
  "Bloqueado Ate (ms)"
];

const FUEL_HEADERS = [
  "ID",
  "Data (ISO)",
  "Data",
  "Quilometragem (km)",
  "Quanto Abasteceu (R$)",
  "Tipo de Combustível",
  "Valor do Litro (R$/L)",
  "Litros Calculados (L)",
  "Crédito ou Débito",
  "Posto / Observação",
  "Atualizado Em",
  "Atualizado Por"
];

const MAINT_HEADERS = [
  "ID",
  "Data (ISO)",
  "Data da Troca",
  "Peça Trocada / Serviço",
  "Feita por Quem (Mecânico/Oficina)",
  "Onde Comprou a Peça",
  "Valor da Peça (R$)",
  "Valor Mão de Obra (R$)",
  "Valor Total (R$)",
  "Quilometragem na Troca (km)",
  "Crédito ou Débito",
  "Detalhes / Garantia",
  "Atualizado Em",
  "Atualizado Por"
];

const LOG_HEADERS = ["Data/Hora", "Usuario", "Evento", "Detalhe"];

// ============================== MENU DO DONO NA PLANILHA ==============================

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu("🔒 Argo Segurança")
    .addItem("➕ Criar / Alterar Usuário e Senha", "menuCriarUsuario")
    .addItem("🚫 Bloquear / Desativar Usuário", "menuDesativarUsuario")
    .addItem("🔑 Encerrar Todas as Sessões Ativas", "menuEncerrarSessoes")
    .addSeparator()
    .addItem("⚙️ Preparar Abas da Planilha Agora", "prepararAbas")
    .addToUi();
}

function prepararAbas() {
  const shUsers = getSheet_(SHEET_USERS, USER_HEADERS);
  getSheet_(SHEET_FUEL, FUEL_HEADERS);
  getSheet_(SHEET_MAINT, MAINT_HEADERS);
  getSheet_(SHEET_LOG, LOG_HEADERS);

  // Se a aba Usuarios estiver vazia (sem nenhuma linha abaixo do cabeçalho),
  // cria a linha inicial do proprietário da planilha para facilitar o 1º uso:
  if (shUsers.getLastRow() < 2) {
    let ownerEmail = "admin";
    try {
      const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
      if (ss.getOwner() && ss.getOwner().getEmail()) {
        ownerEmail = ss.getOwner().getEmail().toLowerCase();
      }
    } catch (_) {}
    shUsers.appendRow([
      ownerEmail,
      "argo2025",
      "SIM",
      "DONO",
      nowStr_(),
      "Altere a senha na coluna B ou pelo menu 🔒 Argo Segurança",
      0,
      0
    ]);
  }

  try {
    const p = shUsers.protect().setDescription("Aba de Login — Apenas o Dono da Planilha");
    p.setWarningOnly(false);
    const eds = p.getEditors();
    if (eds.length) p.removeEditors(eds);
    if (p.canDomainEdit()) p.setDomainEdit(false);
  } catch (_) {}
}

function menuCriarUsuario() {
  const ui = SpreadsheetApp.getUi();
  const r1 = ui.prompt(
    "Liberar Acesso no Sistema do Argo",
    "Digite o Login ou E-mail que terá acesso:",
    ui.ButtonSet.OK_CANCEL
  );
  if (r1.getSelectedButton() !== ui.Button.OK) return;
  const user = normUser_(r1.getResponseText());
  if (!user || user.length < 3) {
    ui.alert("Informe um login/e-mail válido (mínimo 3 caracteres).");
    return;
  }

  const r2 = ui.prompt(
    "Definir Senha",
    "Digite a senha para '" + user + "' (mínimo 4 caracteres):",
    ui.ButtonSet.OK_CANCEL
  );
  if (r2.getSelectedButton() !== ui.Button.OK) return;
  const pass = String(r2.getResponseText() || "").trim();
  if (pass.length < 4) {
    ui.alert("A senha deve ter pelo menos 4 caracteres.");
    return;
  }

  upsertUser_(user, pass, "DONO");
  log_(user, "USUARIO_LIBERADO", "Criado/atualizado pelo dono na planilha");
  ui.alert("✅ Usuário '" + user + "' liberado com senha criptografada na aba Usuarios!");
}

function menuDesativarUsuario() {
  const ui = SpreadsheetApp.getUi();
  const r = ui.prompt("Bloquear Acesso", "Digite o login/e-mail que deseja bloquear:", ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  const user = normUser_(r.getResponseText());
  const sh = getSheet_(SHEET_USERS, USER_HEADERS);
  const row = findUserRow_(sh, user);
  if (!row) {
    ui.alert("Usuário não encontrado na aba Usuarios.");
    return;
  }
  sh.getRange(row, 3).setValue("NAO");
  revokeUserTokens_(user);
  log_(user, "USUARIO_BLOQUEADO", "Bloqueado pelo dono");
  ui.alert("🚫 Acesso de '" + user + "' bloqueado imediatamente.");
}

function menuEncerrarSessoes() {
  const props = PropertiesService.getScriptProperties();
  const all = props.getProperties();
  Object.keys(all).forEach(k => {
    if (k.indexOf("T_") === 0) props.deleteProperty(k);
  });
  log_("-", "SESSOES_ENCERRADAS", "Todas as sessões encerradas pelo dono");
  SpreadsheetApp.getUi().alert("🔑 Todas as sessões ativas foram desconectadas.");
}

// ============================== ENDPOINTS WEB (GITHUB PAGES) ==============================

function doGet() {
  prepararAbas();
  return out_({
    ok: true,
    service: "Fiat Argo 2024/25 Vermelho — Backend Google Planilhas Ativo",
    spreadsheetId: SPREADSHEET_ID
  });
}

function doPost(e) {
  let body;
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || "{}");
  } catch (_) {
    return out_({ ok: false, error: "Formato de requisição inválido." });
  }

  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
  } catch (_) {
    return out_({ ok: false, error: "Planilha ocupada sincronizando. Tente novamente em instantes." });
  }

  try {
    prepararAbas();
    const action = String(body.action || "");

    if (action === "login") {
      return out_(login_(body));
    }

    const user = validateToken_(body.token);
    if (!user) {
      return out_({
        ok: false,
        code: "SESSAO_EXPIRADA",
        error: "Sua sessão expirou ou o acesso foi revogado na planilha. Faça login novamente."
      });
    }

    switch (action) {
      case "whoami":
        return out_({ ok: true, user: user });
      case "pull":
        return out_({
          ok: true,
          user: user,
          fuelRecords: readFuel_(),
          maintRecords: readMaint_(),
          syncedAt: nowStr_()
        });
      case "push":
        return out_(push_(body, user));
      case "changePassword":
        return out_(changePassword_(body, user));
      case "logout":
        deleteToken_(body.token);
        return out_({ ok: true });
      default:
        return out_({ ok: false, error: "Ação desconhecida: " + action });
    }
  } catch (err) {
    return out_({
      ok: false,
      error: "Erro na planilha: " + String(err && err.message ? err.message : err)
    });
  } finally {
    lock.releaseLock();
  }
}

// ============================== VALIDAÇÃO DE LOGIN NA ABA `Usuarios` ==============================

function login_(body) {
  const user = normUser_(body.user);
  const pass = String(body.pass || "").trim();
  const sh = getSheet_(SHEET_USERS, USER_HEADERS);
  const row = findUserRow_(sh, user);
  const invalidMsg = {
    ok: false,
    error: "Acesso negado. Verifique se o seu Login/Senha está cadastrado e marcado como 'SIM' na aba 'Usuarios' da planilha."
  };

  if (!row || !pass) {
    Utilities.sleep(500);
    log_(user || "?", "LOGIN_NEGADO", "Usuário não consta na aba Usuarios");
    return invalidMsg;
  }

  const vals = sh.getRange(row, 1, 1, 8).getValues()[0];
  const storedPassField = String(vals[1] || "").trim();
  const liberado = String(vals[2] || "").trim().toUpperCase();
  const perfil = String(vals[3] || "MOTORISTA").trim();
  const falhas = Number(vals[6]) || 0;
  const bloqAte = Number(vals[7]) || 0;

  if (liberado !== "SIM" && liberado !== "S" && liberado !== "TRUE" && liberado !== "1") {
    Utilities.sleep(500);
    log_(user, "LOGIN_BLOQUEADO", "Coluna Liberado está como: " + liberado);
    return {
      ok: false,
      error: "Este usuário está desativado na aba 'Usuarios' da planilha (Coluna 'Liberado' precisa estar como SIM)."
    };
  }

  if (bloqAte > Date.now()) {
    const mins = Math.ceil((bloqAte - Date.now()) / 60000);
    return {
      ok: false,
      error: "Muitas tentativas incorretas. Aguarde " + mins + " min ou zere a coluna de bloqueio na aba 'Usuarios'."
    };
  }

  let passwordMatched = false;

  // Verifica se a senha na planilha já está com hash SHA256$<salt>$<hash> ou se o dono acabou de digitar em texto na célula
  if (storedPassField.indexOf("SHA256$") === 0) {
    const parts = storedPassField.split("$");
    const salt = parts[1] || "";
    const expectedHash = parts[2] || "";
    passwordMatched = safeEq_(hashPass_(salt, pass), expectedHash);
  } else if (storedPassField.length > 0) {
    // O dono digitou uma senha diretamente na célula da coluna B na planilha!
    passwordMatched = safeEq_(storedPassField, pass);
    if (passwordMatched) {
      // Criptografa imediatamente na própria célula para proteger a senha!
      const newSalt = Utilities.getUuid();
      const newHash = hashPass_(newSalt, pass);
      sh.getRange(row, 2).setNumberFormat("@").setValue("SHA256$" + newSalt + "$" + newHash);
    }
  }

  if (!passwordMatched) {
    const nextFails = falhas + 1;
    sh.getRange(row, 7).setValue(nextFails);
    if (nextFails >= MAX_FAILS) {
      sh.getRange(row, 7).setValue(0);
      sh.getRange(row, 8).setValue(Date.now() + LOCK_MINUTES * 60000);
      log_(user, "BLOQUEIO_TEMPORARIO", nextFails + " senhas incorretas");
    } else {
      log_(user, "SENHA_INCORRETA", "Tentativa " + nextFails + "/" + MAX_FAILS);
    }
    Utilities.sleep(500);
    return invalidMsg;
  }

  sh.getRange(row, 6).setValue(nowStr_());
  sh.getRange(row, 7).setValue(0);
  sh.getRange(row, 8).setValue(0);

  const ttl = body.remember ? TOKEN_TTL_REMEMBER_MS : TOKEN_TTL_SHORT_MS;
  const token = newToken_(user, ttl);
  log_(user, "LOGIN_SUCESSO", "Acesso autorizado (" + perfil + ")");

  return {
    ok: true,
    user: user,
    role: perfil,
    token: token,
    fuelRecords: readFuel_(),
    maintRecords: readMaint_(),
    syncedAt: nowStr_()
  };
}

function upsertUser_(user, plainPass, role) {
  const sh = getSheet_(SHEET_USERS, USER_HEADERS);
  const salt = Utilities.getUuid();
  const encoded = "SHA256$" + salt + "$" + hashPass_(salt, plainPass);
  const row = findUserRow_(sh, user);
  sh.getRange(1, 1, Math.max(2, sh.getMaxRows()), 4).setNumberFormat("@");
  if (row) {
    sh.getRange(row, 2).setValue(encoded);
    sh.getRange(row, 3).setValue("SIM");
    sh.getRange(row, 7).setValue(0);
    sh.getRange(row, 8).setValue(0);
  } else {
    sh.appendRow([user, encoded, "SIM", role || "DONO", nowStr_(), "", 0, 0]);
  }
}

function changePassword_(body, user) {
  const oldP = String(body.oldPass || "").trim();
  const newP = String(body.newPass || "").trim();
  if (newP.length < 4) {
    return { ok: false, error: "A nova senha deve ter pelo menos 4 caracteres." };
  }
  const sh = getSheet_(SHEET_USERS, USER_HEADERS);
  const row = findUserRow_(sh, user);
  if (!row) return { ok: false, error: "Usuário não encontrado." };

  const stored = String(sh.getRange(row, 2).getValue() || "").trim();
  let validOld = false;
  if (stored.indexOf("SHA256$") === 0) {
    const p = stored.split("$");
    validOld = safeEq_(hashPass_(p[1] || "", oldP), p[2] || "");
  } else {
    validOld = safeEq_(stored, oldP);
  }

  if (!validOld) {
    Utilities.sleep(500);
    return { ok: false, error: "A senha atual digitada está incorreta." };
  }

  upsertUser_(user, newP);
  revokeUserTokens_(user);
  const newTok = newToken_(user, TOKEN_TTL_REMEMBER_MS);
  log_(user, "SENHA_ALTERADA", "Senha atualizada pelo painel web");
  return { ok: true, token: newTok };
}

function newToken_(user, ttlMs) {
  cleanupTokens_();
  const token = Utilities.getUuid() + Utilities.getUuid().replace(/-/g, "");
  PropertiesService.getScriptProperties().setProperty("T_" + tokHash_(token), user + "|" + (Date.now() + ttlMs));
  return token;
}

function validateToken_(token) {
  if (!token) return null;
  const key = "T_" + tokHash_(String(token));
  const raw = PropertiesService.getScriptProperties().getProperty(key);
  if (!raw) return null;
  const parts = raw.split("|");
  if (Number(parts[1]) < Date.now()) {
    PropertiesService.getScriptProperties().deleteProperty(key);
    return null;
  }
  const sh = getSheet_(SHEET_USERS, USER_HEADERS);
  const row = findUserRow_(sh, parts[0]);
  if (!row) return null;
  const lib = String(sh.getRange(row, 3).getValue() || "").trim().toUpperCase();
  if (lib !== "SIM" && lib !== "S" && lib !== "TRUE" && lib !== "1") return null;
  return parts[0];
}

function deleteToken_(token) {
  if (token) PropertiesService.getScriptProperties().deleteProperty("T_" + tokHash_(String(token)));
}

function revokeUserTokens_(user) {
  const props = PropertiesService.getScriptProperties();
  const all = props.getProperties();
  Object.keys(all).forEach(k => {
    if (k.indexOf("T_") === 0 && all[k].split("|")[0] === user) props.deleteProperty(k);
  });
}

function cleanupTokens_() {
  const props = PropertiesService.getScriptProperties();
  const all = props.getProperties();
  const now = Date.now();
  Object.keys(all).forEach(k => {
    if (k.indexOf("T_") === 0 && Number(all[k].split("|")[1]) < now) props.deleteProperty(k);
  });
}

function normUser_(u) {
  return String(u || "").trim().toLowerCase().slice(0, 120);
}

function findUserRow_(sh, user) {
  const last = sh.getLastRow();
  if (last < 2 || !user) return 0;
  const names = sh.getRange(2, 1, last - 1, 1).getValues();
  for (let i = 0; i < names.length; i++) {
    if (String(names[i][0] || "").trim().toLowerCase() === user) return i + 2;
  }
  return 0;
}

function toHex_(bytes) {
  return bytes.map(b => ("0" + (b & 0xff).toString(16)).slice(-2)).join("");
}

function hashPass_(salt, pass) {
  let h = salt + "|" + pass;
  for (let i = 0; i < 300; i++) {
    h = toHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + h));
  }
  return h;
}

function tokHash_(t) {
  return toHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, "argo-token|" + t));
}

function safeEq_(a, b) {
  a = String(a);
  b = String(b);
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

// ============================== LEITURA E GRAVAÇÃO DE DADOS ==============================

function push_(body, user) {
  const fuel = Array.isArray(body.fuelRecords) ? body.fuelRecords : null;
  const maint = Array.isArray(body.maintRecords) ? body.maintRecords : null;
  if (!fuel || !maint) return { ok: false, error: "Dados de sincronização ausentes." };
  if (fuel.length > MAX_RECORDS || maint.length > MAX_RECORDS) {
    return { ok: false, error: "Limite de registros excedido." };
  }
  const now = nowStr_();
  writeFuel_(fuel, now, user);
  writeMaint_(maint, now, user);
  log_(user, "SINCRONIZACAO", "Combustível: " + fuel.length + " | Peças: " + maint.length);
  return { ok: true, syncedAt: now, fuelCount: fuel.length, maintCount: maint.length };
}

function num_(v) {
  const n = Number(v);
  return isFinite(n) && n >= 0 ? n : 0;
}

function txt_(v, max) {
  const s = String(v == null ? "" : v).replace(/^[=+\-@]+/, "");
  return s.slice(0, max || 200);
}

function writeFuel_(records, now, user) {
  const sh = getSheet_(SHEET_FUEL, FUEL_HEADERS);
  if (sh.getLastRow() > 1) {
    sh.getRange(2, 1, sh.getLastRow() - 1, FUEL_HEADERS.length).clearContent();
  }
  if (!records.length) return;
  const rows = records.map(r => {
    const total = num_(r.totalAmountPaid);
    const price = num_(r.pricePerLiter);
    return [
      txt_(r.id, 40),
      txt_(r.dateIso, 15),
      txt_(r.dateBr, 15),
      num_(r.odometerKm),
      total,
      txt_(r.fuelType, 40),
      price,
      price > 0 ? Number((total / price).toFixed(2)) : 0,
      txt_(r.paymentMethod, 30),
      txt_(r.stationName, 200),
      now,
      user
    ];
  });
  sh.getRange(2, 1, rows.length, FUEL_HEADERS.length).setValues(rows);
}

function readFuel_() {
  const sh = getSheet_(SHEET_FUEL, FUEL_HEADERS);
  const last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, FUEL_HEADERS.length).getValues()
    .filter(r => r[0] !== "" && Number(r[4]) > 0)
    .map(r => ({
      id: Number(r[0]) || Date.now(),
      dateIso: String(r[1] || ""),
      dateBr: String(r[2] || ""),
      odometerKm: Number(r[3]) || 0,
      totalAmountPaid: Number(r[4]) || 0,
      fuelType: String(r[5] || "Gasolina Comum"),
      pricePerLiter: Number(r[6]) || 0,
      liters: Number(r[7]) || 0,
      paymentMethod: String(r[8] || "Crédito"),
      stationName: String(r[9] || "")
    }));
}

function writeMaint_(records, now, user) {
  const sh = getSheet_(SHEET_MAINT, MAINT_HEADERS);
  if (sh.getLastRow() > 1) {
    sh.getRange(2, 1, sh.getLastRow() - 1, MAINT_HEADERS.length).clearContent();
  }
  if (!records.length) return;
  const rows = records.map(m => {
    const p = num_(m.partCost);
    const l = num_(m.laborCost);
    return [
      txt_(m.id, 40),
      txt_(m.dateIso, 15),
      txt_(m.dateBr, 15),
      txt_(m.partName, 200),
      txt_(m.mechanicOrWorkshop, 200),
      txt_(m.whereBought, 200),
      p,
      l,
      p + l,
      num_(m.odometerKm),
      txt_(m.paymentMethod, 30),
      txt_(m.notes, 400),
      now,
      user
    ];
  });
  sh.getRange(2, 1, rows.length, MAINT_HEADERS.length).setValues(rows);
}

function readMaint_() {
  const sh = getSheet_(SHEET_MAINT, MAINT_HEADERS);
  const last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, MAINT_HEADERS.length).getValues()
    .filter(r => r[0] !== "" && r[3] !== "")
    .map(r => ({
      id: Number(r[0]) || Date.now(),
      dateIso: String(r[1] || ""),
      dateBr: String(r[2] || ""),
      partName: String(r[3] || ""),
      mechanicOrWorkshop: String(r[4] || ""),
      whereBought: String(r[5] || ""),
      partCost: Number(r[6]) || 0,
      laborCost: Number(r[7]) || 0,
      totalCost: Number(r[8]) || 0,
      odometerKm: Number(r[9]) || 0,
      paymentMethod: String(r[10] || "Crédito"),
      notes: String(r[11] || "")
    }));
}

function getSheet_(name, headers) {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
  }
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, headers.length)
      .setValues([headers])
      .setBackground(name === SHEET_USERS ? "#047857" : name === SHEET_MAINT ? "#1D4ED8" : name === SHEET_LOG ? "#334155" : "#B91C1C")
      .setFontColor("#FFFFFF")
      .setFontWeight("bold");
    sh.setFrozenRows(1);
  }
  return sh;
}

function log_(user, evento, detalhe) {
  try {
    const sh = getSheet_(SHEET_LOG, LOG_HEADERS);
    sh.appendRow([nowStr_(), user, evento, detalhe || ""]);
    if (sh.getLastRow() > 3000) sh.deleteRows(2, 500);
  } catch (_) {}
}

function nowStr_() {
  return Utilities.formatDate(new Date(), "America/Sao_Paulo", "dd/MM/yyyy HH:mm:ss");
}

function out_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
