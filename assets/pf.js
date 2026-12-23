/* ============================================================================
   App Pro Farmer (dal 29/10/2026)
   ----------------------------------------------------------------------------
   L'app dell'allevatore: si entra con e-mail e codice (come in Riposa Pro) e
   nella home ci sono le app: Riposa e Presenze e turni.

   Ruoli (li decide il database, 36-app-pro-farmer.sql):
     - titolare: home, poi Presenze con Oggi, Turni, Ferie, Mese, Altro;
     - dipendente: va dritto a Presenze con Timbra, Turni, Ferie, Compiti;
     - il tablet di stalla col PIN (#chiosco) è stato tolto il 31/10/2026
       (decisione di Giulio): ognuno timbra dal suo telefono.
   ?demo: tutto con il finto database di demo.js, niente parte verso Supabase.

   Senza rete: le timbrature restano in una coda sul telefono (con l'ora del
   momento e una chiave) e partono da sole quando torna il segnale; il
   database le riconosce se arrivano due volte.
   ========================================================================== */

const PF = (() => {
  const SUPABASE = {
    url: 'https://gmhmxybqmkcmnbjdnslz.supabase.co',
    chiave: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImdtaG14eWJxbWtjbW5iamRuc2x6Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTI2NjM4OTgsImV4cCI6MjEwODIzOTg5OH0.af0OZrnCjJ6Wznmv0vmimnUSOPeLcrRSU5AhyvIRNBc'
  };
  const VAPID = 'BBMiPSY2ADgUWEiZE7vpPz6aJLnfxfM-rUjhZKuNp2nQh8nv7NSMChvyL_MMjIEUnc1c3CZO_OflRINeQX_nZo4';
  const LIB = {
    // dal 22/12/2026 la copia sta qui (scaricata da cdnjs, impronta sha512 uguale a quella pubblicata):
    // niente script esterni con l'accesso del titolare, e l'Excel si fa anche senza rete
    xlsx: 'assets/vendor/xlsx-0.18.5.full.min.js'
  };
  const INDIRIZZO = 'https://easy.profarmer.it/';
  const DEMO = new URLSearchParams(location.search).has('demo');
  const K_CODA = 'pf-coda';
  const MANSIONI = ['Mungitura', 'Alimentazione', 'Pulizia cuccette', 'Vitelli', 'Manutenzione', 'Altro'];
  const TIPI = { ferie: 'Ferie', riposo: 'Riposo', permesso: 'Permesso', malattia: 'Malattia', assente: 'Assente' };
  const GIORNI = ['', 'Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì', 'Sabato', 'Domenica'];
  const MESI = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];

  let sb = null, A = null, emailAccesso = '', orologio = null;
  let settimana = Conti.lunediDi(Conti.oggi()), mese = Conti.oggi().slice(0, 7), datiMese = null;
  let paghe = null;                        // { persona: paga oraria netta }, solo per il titolare (dal 31/10/2026)
  let giornoVisto = Conti.oggi();          // il giorno della settimana mostrato sul telefono
  const app = () => document.getElementById('app');
  /* La lingua (3/11/2026): prima dell'accesso quella scelta sul telefono o del
     telefono; dopo, quella della persona. Il titolare usa l'italiano. */
  let LINGUA = 'it', linguaScelta = false, ridisegnaAccesso = () => mostraAccesso();
  const L = (s, v) => Lingue.t(LINGUA, s, v);
  function impostaLingua(l, ricorda) {
    LINGUA = Lingue.info(l).id;
    if (ricorda) scrivi('pf-lingua', LINGUA);
    document.documentElement.lang = LINGUA;
    document.documentElement.dir = Lingue.info(LINGUA).rtl ? 'rtl' : 'ltr';
  }
  impostaLingua(leggi('pf-lingua', null) || Lingue.delTelefono());
  const sceltaLingua = id => `<select id="${id}" class="scelta-lingua" aria-label="Lingua / Language">${Lingue.ELENCO.map(l =>
    `<option value="${l.id}"${l.id === LINGUA ? ' selected' : ''}>${esc(l.nome)}</option>`).join('')}</select>`;

  /* ---------------------------------------------------------------- utilità */
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nome = p => p ? `${p.nome}${p.cognome ? ' ' + p.cognome : ''}` : '';
  const iniziale = p => (p && p.nome ? p.nome[0] : '?').toUpperCase();
  const dataIt = g => { const [a, m, d] = g.split('-'); return `${+d}/${+m}`; };
  const dataLunga = g => { if (LINGUA !== 'it') return Lingue.dataLunga(LINGUA, g); const d = new Date(g + 'T12:00:00Z'); return `${GIORNI[Conti.giornoSettimana(g)].toLowerCase()} ${d.getUTCDate()} ${MESI[d.getUTCMonth()]}`; };
  const nomeGiorno = g => LINGUA === 'it' ? GIORNI[Conti.giornoSettimana(g)] : Lingue.giorno(LINGUA, g);
  const tipoT = k => L(TIPI[k]);
  const bdi = t => `<bdi dir="ltr">${t}</bdi>`;     // orari e durate restano da sinistra anche in arabo e urdu
  const ora = iso => Conti.roma(iso).ora;
  const titolare = () => A && A.io.ruolo === 'titolare';
  const amministratore = () => !!(A && A.io.amministratore);   // l'amministratore di Easy (51-amministratore-easy.sql)
  const persona = id => A.persone.find(p => p.id === id);
  function nuovaChiave() {
    if (crypto.randomUUID) return crypto.randomUUID();
    return Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
  }
  function leggi(k, d) { try { return JSON.parse(localStorage.getItem(k) || 'null') ?? d; } catch (e) { return d; } }
  function scrivi(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }

  function toast(t) {
    document.querySelectorAll('.toast').forEach(x => x.remove());
    const el = document.createElement('div');
    el.className = 'toast'; el.setAttribute('role', 'status'); el.textContent = t;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 3200);
  }
  function caricaLib(url, globale) {
    if (window[globale]) return Promise.resolve(window[globale]);
    return new Promise((ok, ko) => {
      const s = document.createElement('script');
      s.src = url; s.onload = () => ok(window[globale]); s.onerror = () => ko(new Error('Senza rete non si carica: riprova con il segnale.'));
      document.head.appendChild(s);
    });
  }

  /* ------------------------------------------------------------ il database */
  function collegamento() {
    if (sb || DEMO) return sb;
    sb = window.supabase.createClient(SUPABASE.url, SUPABASE.chiave, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'pf-accesso' }
    });
    return sb;
  }
  function rpc(nome, args) {
    if (DEMO) return PFDemo.rpc(nome, args);
    return collegamento().rpc(nome, args).then(({ data, error }) => {
      // accesso scaduto o chiuso da un altro dispositivo: non è «senza rete» (20/12/2026)
      if (error) throw Object.assign(new Error(error.message), { delDatabase: error.code === 'P0001',
        accesso: error.code === '42501' || error.code === 'PGRST301' || error.code === 'PGRST303' });
      return data;
    });
  }
  /* Con segnale debole una chiamata può restare appesa per minuti: dopo «ms» si
     considera senza rete (20/12/2026). La timbratura allora va nella coda; se in
     realtà era arrivata, la chiave evita il doppione. */
  function rpcTempo(nome, args, ms) {
    return Promise.race([rpc(nome, args), new Promise((_, ko) => setTimeout(() => ko(new Error('tempo scaduto')), ms))]);
  }
  const motivo = e => e && e.delDatabase ? e.message
    : navigator.onLine === false ? L('Sei senza rete: riprova quando torna il segnale.') : L('Qualcosa non è andato: riprova tra poco.');

  /* -------------------------------------------------------------- l'accesso
     Porta unica dal 21/11/2026 (scelta di Giulio: prima c'erano «Entra»,
     «Primo accesso» e «Crea l'account», e chi arrivava non sapeva quale
     toccare). Si scrive solo l'e-mail e «Avanti»; l'app chiede a
     pf-controlla-email se ha già una password:
       - sì → si scrive la password (con «Password dimenticata?»);
       - no (invitato dal titolare, o nuovo) → codice di 6 cifre, poi la password;
         dopo l'accesso l'app mostra l'invito (92) o il modulo per chiedere Easy.
     Se il controllo non risponde si manda il codice: chi aveva già una password,
     dopo il codice, può «Tenere la password di prima». */
  function mostraAccesso(msg, info, scritta) {
    fermaOrologio(); ridisegnaAccesso = () => mostraAccesso(null, null, (document.getElementById('email') || {}).value);
    app().className = '';
    app().innerHTML = `<div class="accesso">
      <div class="testa-accesso"><img class="logo" src="assets/logo-bianco.png" alt="Pro Farmer">${sceltaLingua('lingua-accesso')}</div>
      <h1>${L('Entra in Easy')}</h1>
      <p class="sotto">${L('Scrivi la tua e-mail e tocca «Avanti». Se è la prima volta, ti mandiamo un codice di 6 cifre.')}</p>
      <form id="f-email" class="campo" novalidate>
        <label for="email">${L('La tua e-mail')}</label>
        <input id="email" name="email" type="email" inputmode="email" autocomplete="username" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="go" value="${esc(scritta != null ? scritta : emailAccesso)}">
        <div class="antirobot" data-antirobot aria-live="polite"></div>
        <button class="btn pieno" style="margin-top:8px">${L('Avanti')}</button>
      </form>
      ${msg ? `<p class="errore" role="alert">${esc(msg)}</p>` : ''}
      ${info ? `<p class="sotto" role="status">${esc(info)}</p>` : ''}
      <p class="sotto">${L('Se sei un dipendente, l’accesso te lo manda il tuo titolare.')}</p>
      <p class="sotto"><a href="?demo">Guarda la demo</a></p>
    </div>`;
    document.getElementById('f-email').addEventListener('submit', ev => {
      ev.preventDefault();
      const scritto = document.getElementById('email').value;
      const e = scritto.trim().toLowerCase();
      if (!emailValida(e)) return mostraAccesso(L('Scrivi un’e-mail completa, per esempio nome@libero.it.'), null, scritto);
      emailAccesso = e;
      const b = ev.currentTarget.querySelector('.btn');
      b.style.pointerEvents = 'none'; b.textContent = L('Controllo…');
      giaRegistrata(e).then(stato => {
        if (stato === 'gia') return mostraEntra();
        if (stato === 'troppi') return mostraAccesso(L('Troppi tentativi: aspetta 15 minuti e riprova.'), null, scritto);
        chiediCodice(e, b, true, m => mostraAccesso(m, null, scritto), 'primo');
      });
    });
  }
  // L'e-mail ha già una password: la si scrive, o «Password dimenticata?» manda il codice.
  function mostraEntra(msg) {
    fermaOrologio(); ridisegnaAccesso = () => mostraEntra();
    app().className = '';
    app().innerHTML = `<div class="accesso">
      <div class="testa-accesso"><img class="logo" src="assets/logo-bianco.png" alt="Pro Farmer">${sceltaLingua('lingua-accesso')}</div>
      <h1>${L('Entra in Easy')}</h1>
      <p class="sotto"><b>${esc(emailAccesso).replace('@', '@<wbr>')}</b> · <a href="#" id="altra-email">${L('Ho sbagliato e-mail')}</a></p>
      <form id="f-entra" class="campo" novalidate>
        <input type="email" name="email" autocomplete="username" value="${esc(emailAccesso)}" hidden>
        <label for="password">${L('La password')}</label>
        <div class="campo-pw"><input id="password" name="password" type="password" autocomplete="current-password" enterkeyhint="go">
          <button type="button" class="mostra-pw" aria-label="${L('Mostra')}" aria-pressed="false">${L('Mostra')}</button></div>
        <div class="antirobot" data-antirobot aria-live="polite"></div>
        <button class="btn pieno" style="margin-top:8px">${L('Entra')}</button>
      </form>
      ${msg ? `<p class="errore" role="alert">${esc(msg)}</p>` : ''}
      <p class="sotto" style="text-align:center"><a href="#" id="pw-persa">${L('Password dimenticata?')}</a></p>
    </div>`;
    occhio();
    const p = document.getElementById('password'); p.focus();
    document.getElementById('altra-email').addEventListener('click', ev => { ev.preventDefault(); mostraAccesso(); });
    document.getElementById('pw-persa').addEventListener('click', ev => {
      ev.preventDefault();
      const a = ev.currentTarget; a.style.pointerEvents = 'none'; a.textContent = L('Mando il codice…');
      chiediCodice(emailAccesso, null, false, m => mostraEntra(m), 'pw');
    });
    document.getElementById('f-entra').addEventListener('submit', ev => {
      ev.preventDefault();
      const e = emailAccesso, pw = p.value;
      if (!pw) return mostraEntra(L('Scrivi la password.'));
      const b = ev.currentTarget.querySelector('.btn'); b.disabled = true; b.textContent = L('Controllo…');
      Antirobot.token().then(captchaToken => collegamento().auth.signInWithPassword({ email: e, password: pw, options: { captchaToken } })).then(({ error }) => {
        if (!error) { scrivi(K_ATTESA, null); return carica(); }
        const m = String(error.message || '');
        if (Antirobot.errore(error)) return mostraEntra(L('Il controllo anti-robot non è riuscito: ricarica la pagina e riprova.'));
        if (error.status === 429 || /rate|too many/i.test(m)) return mostraEntra(L('Troppi tentativi: aspetta qualche minuto e riprova.'));
        if (/invalid|credentials/i.test(m)) return mostraEntra(L('Password sbagliata. Se non la ricordi, tocca «Password dimenticata?».'));
        mostraEntra(noRete());
      }).catch(() => mostraEntra(noRete()));
    });
  }
  /* Il codice e la password (dal 3/11/2026; dal 21/11 dietro la porta unica).
     Collaudo del 3/11/2026 (App Pro Farmer/collaudo-accesso/): il codice atteso
     resta sul telefono 15 minuti (se la pagina si ricarica mentre si legge
     l'e-mail si riparte dal codice), «Mandami un altro codice», «Ho sbagliato
     e-mail», gli errori di rete non bloccano più il pulsante. */
  const K_ATTESA = 'pf-attesa-codice';
  const attesa = () => { const a = leggi(K_ATTESA, null); return a && Date.now() - a.quando < 15 * 60000 ? a : null; };
  const noRete = () => navigator.onLine === false ? L('Sei senza rete: riprova quando torna il segnale.') : L('Qualcosa non è andato: riprova tra poco.');
  const emailValida = e => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e);
  // Prima del codice: ha già un account con una password? (se il controllo non risponde, si va avanti)
  function giaRegistrata(e) {
    if (DEMO) return Promise.resolve(false);
    // dal 21/11/2026 con il gettone anti-robot (uno nuovo: quello dell'invio del codice è un altro)
    return Antirobot.token().catch(() => '')
      .then(antirobot => collegamento().functions.invoke('pf-controlla-email', { body: { email: e, antirobot } }))
      .then(({ data }) => data && data.ok ? data.stato : 'libera', () => 'libera');
  }
  // crea = l'account può nascere qui (porta unica: invitato o nuovo); per «Password dimenticata?» no
  function chiediCodice(e, el, crea, indietro, modo) {
    if (el) { el.style.pointerEvents = 'none'; el.textContent = L('Mando il codice…'); }
    const torna = indietro || mostraAccesso;
    // l'e-mail del codice nella lingua della pagina
    const lingua = LINGUA;
    Antirobot.token().then(captchaToken => collegamento().auth.signInWithOtp({ email: e, options: { shouldCreateUser: !!crea, data: crea ? { app: 'pf' } : undefined,
      emailRedirectTo: 'https://easy.profarmer.it/' + (lingua !== 'it' ? '?l=' + lingua : ''), captchaToken } })).then(({ error }) => {
      if (!error) {
        scrivi(K_ATTESA, { email: e, crea: !!crea, modo: modo || 'primo', quando: Date.now() });
        return mostraCodice();
      }
      const m = String(error.message || '');
      if (Antirobot.errore(error)) return torna(L('Il controllo anti-robot non è riuscito: ricarica la pagina e riprova.'));
      if (error.status === 429 || /rate|seconds|too many/i.test(m)) {
        // il codice di prima vale ancora: si torna a scriverlo
        const a = attesa();
        if (a && a.email === e) { scrivi(K_ATTESA, { ...a, sospesa: false }); return mostraCodice(L('Il codice che ti abbiamo mandato poco fa vale ancora: scrivilo qui. Se non è arrivato, fra un minuto puoi chiederne un altro.')); }
        return torna(L('Hai chiesto il codice da poco: aspetta un minuto e riprova.'));
      }
      if (/signup|not allowed|not found|user/i.test(m)) return crea
        ? torna(L('Non riesco a creare l’account con questa e-mail: controlla che sia scritta bene e riprova.'))
        : torna(L('Questa e-mail non ha ancora un account: torna all’accesso e tocca «Avanti».'));
      torna(noRete());
    }).catch(() => torna(noRete()));
  }
  function mostraCodice(msg) {
    const a = attesa() || { email: emailAccesso, crea: false, modo: 'primo', quando: Date.now() };
    emailAccesso = a.email;
    ridisegnaAccesso = () => mostraCodice();
    fermaOrologio();
    app().className = '';
    app().innerHTML = `<div class="accesso">
      <div class="testa-accesso"><img class="logo" src="assets/logo-bianco.png" alt="Pro Farmer">${sceltaLingua('lingua-accesso')}</div>
      <h1>${L('Controlla la posta')}</h1>
      <p class="sotto">${L('Ti abbiamo mandato un codice di 6 cifre a {email}. Vale 15 minuti. Se non lo trovi, guarda nella posta indesiderata.', { email: `<b>${esc(a.email)}</b>` })}
        ${L('L’e-mail arriva da Pro Farmer (riposa@profarmer.it).')}</p>
      <form id="f-codice" class="campo" novalidate>
        <label for="codice">${L('Il codice')}</label>
        <input id="codice" inputmode="numeric" autocomplete="one-time-code" maxlength="12" enterkeyhint="go" placeholder="123456">
        <button class="btn pieno" style="margin-top:8px">${L('Avanti')}</button>
      </form>
      ${msg ? `<p class="errore" role="alert">${esc(msg)}</p>` : ''}
      <button class="btn sec pieno" id="di-nuovo" type="button">${L('Mandami un altro codice')}</button>
      <p class="sotto"><a href="#" id="altra-email">${L('Ho sbagliato e-mail')}</a> · <a href="#" id="altra">${L('← Torna all’accesso')}</a></p>
    </div>`;
    const indietro = () => mostraAccesso(null, null, a.email);
    document.getElementById('altra').addEventListener('click', ev => { ev.preventDefault(); scrivi(K_ATTESA, { ...a, sospesa: true }); mostraAccesso(); });
    // il codice resta valido: se si richiede per la stessa e-mail entro un minuto si torna a scriverlo
    document.getElementById('altra-email').addEventListener('click', ev => { ev.preventDefault(); scrivi(K_ATTESA, { ...a, sospesa: true }); indietro(); });
    // «Mandami un altro codice» dopo 60 secondi (prima Supabase dice di aspettare)
    const nuovo = document.getElementById('di-nuovo');
    const conta = () => {
      if (!nuovo.isConnected) return clearInterval(giro);
      const s = Math.ceil((a.quando + 60000 - Date.now()) / 1000);
      nuovo.disabled = s > 0;
      nuovo.textContent = s > 0 ? L('Mandami un altro codice (tra {s} s)', { s }) : L('Mandami un altro codice');
    };
    const giro = setInterval(conta, 1000); conta();
    nuovo.addEventListener('click', () => {
      clearInterval(giro);
      chiediCodice(a.email, nuovo, a.crea, m => mostraCodice(m), a.modo);
    });
    const c = document.getElementById('codice'); c.focus();
    document.getElementById('f-codice').addEventListener('submit', ev => {
      ev.preventDefault();
      const codice = c.value.replace(/\D/g, '');
      if (codice.length !== 6) return mostraCodice(L('Il codice ha 6 cifre.'));
      const b = ev.currentTarget.querySelector('button'); b.disabled = true; b.textContent = L('Controllo…');
      collegamento().auth.verifyOtp({ email: a.email, token: codice, type: 'email' }).then(({ error }) => {
        if (error) return mostraCodice(/expired|invalid/i.test(error.message)
          ? L('Codice sbagliato o scaduto. Ricontrolla, o chiedine uno nuovo.') : noRete());
        scrivi(K_ATTESA, null);
        // dopo il codice si sceglie la password; chi ne ha già una scelta da lui la può tenere
        collegamento().auth.getUser().then(({ data }) => {
          const gia = !!(data && data.user && data.user.user_metadata && data.user.user_metadata.password_scelta);
          mostraPassword(() => carica(), gia, null, false, false);
        }, () => mostraPassword(() => carica(), false, null, false, false));
      }).catch(() => mostraCodice(noRete()));
    });
  }
  /* Scegliere (o cambiare) la password. Il campo nascosto con l'e-mail serve
     al telefono per salvarla insieme (Portachiavi, Google). La lingua si chiede
     al dipendente, non al titolare che crea l'account. */
  function mostraPassword(dopo, puoSaltare, msg, giaAccount, titolareNuovo) {
    fermaOrologio();
    ridisegnaAccesso = () => {   // cambiando lingua la password scritta resta
      const v = (document.getElementById('nuova') || {}).value || '';
      mostraPassword(dopo, puoSaltare, null, giaAccount, titolareNuovo);
      document.getElementById('nuova').value = v;
    };
    const rifai = m => mostraPassword(dopo, puoSaltare, m, giaAccount, titolareNuovo);
    app().className = '';
    app().innerHTML = `<div class="accesso">
      <img class="logo" src="assets/logo-bianco.png" alt="Pro Farmer">
      <h1>${L('Scegli la tua password')}</h1>
      ${giaAccount ? `<div class="avviso" role="status">${esc(L('Questa e-mail ha già un account con una password. Se te la ricordi, tocca «Tengo la password di prima» ed entri; se no, scegline una nuova.'))}</div>` : ''}
      <p class="sotto">${L('La prossima volta entri con l’e-mail e questa password. Almeno 8 caratteri: meglio tre parole facili da ricordare.')}</p>
      <form id="f-pw" class="campo" novalidate>
        <input type="email" name="email" autocomplete="username" value="${esc(emailAccesso)}" hidden>
        ${titolareNuovo ? '' : `<label for="lingua-accesso">${L('In che lingua vuoi usare l’app?')}</label>
        ${sceltaLingua('lingua-accesso')}`}
        <label for="nuova" style="margin-top:8px">${L('La nuova password')}</label>
        <div class="campo-pw"><input id="nuova" name="new-password" type="password" autocomplete="new-password" minlength="8" enterkeyhint="done">
          <button type="button" class="mostra-pw" aria-label="${L('Mostra')}" aria-pressed="false">${L('Mostra')}</button></div>
        <button class="btn pieno" style="margin-top:8px">${L('Salva ed entra')}</button>
      </form>
      ${msg ? `<p class="errore" role="alert">${esc(msg)}</p>` : ''}
      ${puoSaltare ? `<button class="btn sec pieno" id="salta" type="button">${L('Tengo la password di prima')}</button>` : ''}
    </div>`;
    occhio();
    const n = document.getElementById('nuova'); n.focus();
    const salta = document.getElementById('salta');
    if (salta) salta.addEventListener('click', ev => { ev.preventDefault(); dopo(); });
    document.getElementById('f-pw').addEventListener('submit', ev => {
      ev.preventDefault();
      const pw = n.value;
      if (pw.length < 8) return rifai(L('La password deve avere almeno 8 caratteri.'));
      const b = ev.currentTarget.querySelector('.btn'); b.disabled = true; b.textContent = L('Salvo…');
      // 20/12/2026: se l'accesso del momento è scaduto (si è rimasti a lungo su questa schermata)
      // si rinnova una volta e si riprova, prima di rimandare all'inizio
      const salva = () => collegamento().auth.updateUser({ password: pw, data: { password_scelta: true } });
      const scaduto = e => e && e.code !== 'insufficient_aal' && !/aal/i.test(e.message || '') && (e.code === 'reauthentication_needed' || e.status === 401 || /session|jwt/i.test(e.message || ''));
      salva().then(r => scaduto(r.error) ? collegamento().auth.refreshSession().then(s => s.error ? r : salva()) : r).then(({ error }) => {
        if (!error || error.code === 'same_password') { toast(L('Password salvata.')); return dopo(); }
        if (error.code === 'weak_password' || /weak|pwned|leak/i.test(error.message))
          return rifai(L('Questa password è troppo facile, o è già finita in furti di dati su altri siti: scegline un’altra.'));
        // account con la verifica in due passaggi (info@, dalla Classe): la password non si cambia da qui,
        // ma col codice si è già entrati: si va avanti tenendo quella di prima (20/12/2026)
        if (error.code === 'insufficient_aal' || /aal/i.test(error.message || '')) {
          toast(L('La password resta quella di prima.'));
          return dopo();
        }
        if (scaduto(error))
          return mostraAccesso(L('Il codice è scaduto: scrivi la tua e-mail e tocca «Avanti», ti mandiamo un codice nuovo.'));
        rifai(noRete());
      }).catch(() => rifai(noRete()));
    });
  }
  function occhio() {
    document.querySelectorAll('.mostra-pw').forEach(b => b.addEventListener('click', () => {
      const i = b.previousElementSibling, vedi = i.type === 'password';
      i.type = vedi ? 'text' : 'password';
      b.textContent = vedi ? L('Nascondi') : L('Mostra');
      b.setAttribute('aria-pressed', String(vedi));
    }));
  }
  /* ----------------------------------------- la richiesta di attivazione
     Chi ha creato l'account ma non è ancora dentro un'azienda: la richiesta a
     Pro Farmer (cliente piùLact?), poi l'attesa; se rifiutata, il motivo. */
  function richiesta(msg) {
    rpc('pf_mia_richiesta').then(r => {
      emailAccesso = r.email || emailAccesso;
      const q = r.richiesta;
      // un'azienda ha invitato questa e-mail: si entra solo accettando (92, 20/11/2026)
      if (!r.persona && (r.inviti || []).length) return schermoInviti(r.inviti);
      if (r.persona) return schermo(L('Accesso sospeso'), `<p class="sotto">${esc(msg || L('Easy non è attiva per la tua azienda in questo momento: chiedi al tuo titolare.'))}</p>
        <button class="btn pieno" data-az="ricarica">${L('Riprova')}</button>`);
      if (q && q.stato === 'in_attesa') {
        // «Ho ricevuto l'e-mail: entra» premuto prima dell'abilitazione: lo si dice (3/11/2026)
        if (richiesta.vista === q.id) toast('La richiesta è ancora in attesa: quando Pro Farmer la abilita ti arriva un’e-mail.');
        richiesta.vista = q.id;
        return schermo('Richiesta inviata', `<p class="sotto">Il ${dataIt(Conti.roma(q.creata).giorno)} hai chiesto Easy per <b>${esc(q.ragione)}</b>.
        Pro Farmer controlla che sia cliente piùLact e ti abilita: ti arriva un'e-mail. Di solito entro un giorno lavorativo.</p>
        <button class="btn pieno" data-az="ricarica">Ho ricevuto l'e-mail: entra</button>`);
      }
      // dopo un rifiuto il modulo riparte con la ragione sociale di prima
      if (q && q.stato === 'rifiutata' && !formRichiesta.valori) formRichiesta.valori = { ragione: q.ragione };
      formRichiesta(q && q.stato === 'rifiutata' ? q : null, msg);
    }).catch(e => schermo(L('Non riesco a caricare'), `<p class="sotto">${esc(motivo(e))}</p><button class="btn pieno" data-az="ricarica">${L('Riprova')}</button>`));
  }
  function schermo(titolo, corpo) {
    fermaOrologio();
    app().className = '';
    app().innerHTML = `<div class="accesso"><img class="logo" src="assets/logo-bianco.png" alt="Pro Farmer">
      <p class="sotto chi-sono">${L('Sei entrato come')} <b>${esc(emailAccesso).replace('@', '@<wbr>')}</b><br><a href="#" data-az="esci">${L('Esci e cambia account')}</a></p>
      <h1>${esc(titolo)}</h1>${corpo}</div>`;
  }
  /* Gli inviti e la scelta dell'azienda (92, 20/11/2026). Una persona entra in
     un'azienda solo accettando il suo invito, col nome dell'azienda davanti;
     chi è in più aziende sceglie dove lavora adesso (Profilo → «Cambia azienda»). */
  const K_INVITI_DOPO = 'pf-inviti-dopo';
  const invitiDopo = () => { try { return sessionStorage.getItem(K_INVITI_DOPO) === '1'; } catch (e) { return false; } };
  function schermoAccesso(titolo, corpo) {
    fermaOrologio();
    app().className = '';
    app().innerHTML = barraDemo() + `<div class="accesso"><img class="logo" src="assets/logo-bianco.png" alt="Pro Farmer">
      <p class="sotto chi-sono">${L('Sei entrato come')} <b>${esc(emailAccesso || (A && A.io && A.io.email) || '').replace('@', '@<wbr>')}</b><br><a href="#" data-az="esci">${L('Esci e cambia account')}</a></p>
      <h1>${esc(titolo)}</h1>${corpo}</div>`;
  }
  function schermoInviti(inviti, giaDentro) {
    schermoAccesso(inviti.length > 1 ? L('Ti hanno invitato su Easy') : L('{azienda} ti ha invitato su Easy', { azienda: inviti[0].ragione }),
      `<p class="sotto">${L('Entra solo se lavori davvero in questa azienda: vedrà le tue timbrature.')}</p>
      ${inviti.map(i => `<div class="scheda"><p style="margin:0 0 4px"><b>${esc(i.ragione)}</b>${i.comune ? ` · ${esc(i.comune)}` : ''}</p>
        <p class="sotto" style="margin:0 0 10px">${i.ruolo === 'titolare' ? L('Come titolare') : L('Come dipendente')}${i.da ? ' · ' + L('invito di {nome}', { nome: esc(i.da) }) : ''}</p>
        <button class="btn pieno" data-az="accetta-invito" data-id="${esc(i.id)}">${L('Entra in {azienda}', { azienda: esc(i.ragione) })}</button>
        <button class="btn sec pieno" style="margin-top:8px" data-az="rifiuta-invito" data-id="${esc(i.id)}" data-ragione="${esc(i.ragione)}">${L('Non è la mia azienda')}</button></div>`).join('')}
      ${giaDentro ? `<button class="btn chiaro pieno" data-az="inviti-dopo">${L('Decido dopo')}</button>` : ''}`);
  }
  function schermoScegli() {
    schermoAccesso(L('In che azienda lavori adesso?'),
      `<p class="sotto">${L('Sei dentro più aziende. Le timbrature vanno all’azienda che scegli; la cambi quando vuoi dal Profilo.')}</p>
      ${A.mie.aziende.map(z => `<button class="btn${z.id === A.mie.attuale ? '' : ' sec'} pieno" style="margin-top:8px" data-az="scegli-azienda" data-id="${esc(z.id)}">
        ${esc(z.ragione)}${z.comune ? ` · ${esc(z.comune)}` : ''}</button>`).join('')}`);
  }
  function formRichiesta(rifiutata, msg) {
    const v = formRichiesta.valori || {};
    const campo = (id, et, extra = '') => `<div class="campo"><label for="r-${id}">${et}</label><input id="r-${id}" value="${esc(v[id] || '')}" ${extra}></div>`;
    schermo('Chiedi Easy per la tua azienda', `
      ${rifiutata ? `<div class="avviso">La richiesta per ${esc(rifiutata.ragione)} non è stata accettata: ${esc(rifiutata.motivo || '')}</div>` : ''}
      <div class="avviso"><b>${esc(L('Sei un dipendente? Non devi chiedere niente: il tuo titolare ti manda l’accesso, poi entri con questa e-mail.'))}</b></div>
      <p class="sotto">Per i titolari: Easy è gratuita per i clienti piùLact, senza limiti di dipendenti. Pro Farmer controlla e ti abilita.</p>
      <form id="f-rich" class="campo" novalidate style="gap:12px">
        <div class="due">${campo('nome', 'Il tuo nome', 'autocomplete="given-name"')}${campo('cognome', 'Cognome', 'autocomplete="family-name"')}</div>
        ${campo('ragione', 'Ragione sociale dell’azienda', 'autocomplete="organization"')}
        ${campo('piva', 'Partita IVA', 'inputmode="numeric" maxlength="13"')}
        <div class="due">${campo('comune', 'Comune', 'autocomplete="address-level2"')}${campo('provincia', 'Provincia (sigla)', 'maxlength="2" autocapitalize="characters"')}</div>
        ${campo('telefono', 'Telefono', 'type="tel" inputmode="tel" autocomplete="tel"')}
        ${campo('nota', 'Da chi compri piùLact? (facoltativo)', 'placeholder="Per esempio: l’agente Rossi, o Pro Farmer"')}
        <label class="spunta"><input type="checkbox" id="r-ok"> <span>Ho letto e accetto le <a href="#" data-az="doc-condizioni">condizioni d’uso di Easy</a>
          e l'<a href="https://www.iubenda.com/privacy-policy/12376136" target="_blank" rel="noopener">informativa privacy</a>.</span></label>
        <button class="btn pieno">Manda la richiesta</button>
      </form>
      ${msg ? `<p class="errore" role="alert">${esc(msg)}</p>` : ''}`);
    document.getElementById('f-rich').addEventListener('submit', ev => {
      ev.preventDefault();
      const d = {};
      ['nome', 'cognome', 'ragione', 'piva', 'comune', 'provincia', 'telefono', 'nota'].forEach(k => { d[k] = document.getElementById('r-' + k).value.trim(); });
      formRichiesta.valori = d;
      if (!d.nome || d.ragione.length < 2) return formRichiesta(rifiutata, 'Scrivi il tuo nome e la ragione sociale.');
      if (!/^(IT)?\s*\d{11}$/i.test(d.piva.replace(/\s/g, ''))) return formRichiesta(rifiutata, 'La partita IVA ha 11 cifre.');
      if (!document.getElementById('r-ok').checked) return formRichiesta(rifiutata, 'Per mandare la richiesta accetta le condizioni d’uso.');
      const b = ev.currentTarget.querySelector('.btn'); b.disabled = true; b.textContent = 'Mando…';
      rpc('pf_chiedi', { p: { ...d, condizioni: Documenti.CONDIZIONI } }).then(() => { formRichiesta.valori = null; richiesta(); })
        .catch(e => formRichiesta(rifiutata, motivo(e)));
    });
  }
  function esci() {
    // timbrature ancora sul telefono: partono solo se questa persona rientra da qui (22/12/2026)
    const n = A && A.io ? codaMia() : 0;
    if (n && !DEMO && !confirm(L('Hai {n} timbrature salvate sul telefono che non sono ancora partite: partiranno solo quando rientri da questo telefono. Vuoi uscire lo stesso?', { n }))) return;
    togliNotifiche().finally(() => {
      if (DEMO) { location.href = location.pathname; return; }
      scrivi(K_ATTESA, null); scrivi(K_COPIA, null);
      paghe = null; datiMese = null; esco = true;
      // niente della persona di prima per chi entra dopo sullo stesso telefono (22/12/2026)
      formRichiesta.valori = null; emailAccesso = '';
      try { sessionStorage.removeItem(K_INVITI_DOPO); } catch (e) {}
      // solo su questo telefono: gli altri dispositivi della persona restano dentro (20/12/2026)
      collegamento().auth.signOut({ scope: 'local' }).catch(() => {}).then(() => { esco = false; A = null; location.hash = ''; mostraAccesso(); });
    });
  }
  let esco = false;
  /* L'accesso chiuso da fuori (password cambiata, sessione tolta): si torna all'accesso
     invece di restare in un «senza rete» che non finisce. La coda resta sul telefono. */
  function accessoScaduto() {
    if (DEMO || esco) return;
    collegamento().auth.refreshSession().then(({ data }) => {
      if (data && data.session) return carica();
      A = null; mostraAccesso(L('Il tuo accesso è scaduto: entra di nuovo.'));
    }).catch(() => { A = null; mostraAccesso(L('Il tuo accesso è scaduto: entra di nuovo.')); });
  }

  /* --------------------------------------------------- la copia sul telefono
     Dal 20/12/2026 l'ultima area caricata resta sul telefono: se l'app si apre in
     stalla senza segnale (su iPhone l'app in sottofondo viene chiusa spesso), si
     disegna da quella e si può timbrare (la timbratura va nella coda). */
  const K_COPIA = 'pf-copia';
  function salvaCopia() {
    if (DEMO || !A) return;
    try { localStorage.setItem(K_COPIA, JSON.stringify({ quando: Date.now(), A })); } catch (e) {}
  }
  function copia() {
    const c = leggi(K_COPIA, null);
    return c && c.A && Date.now() - c.quando < 7 * 864e5 ? c.A : null;
  }
  // le timbrature mie ancora in coda si vedono subito (il pulsante non torna a «Entrata»)
  function uniscoCoda() {
    if (!A || !A.io) return;
    for (const c of leggi(K_CODA, [])) {
      if (c.tipo !== 'io' || !miaInCoda(c) || A.timbrature.some(t => t.id === c.args.p_chiave)) continue;
      A.timbrature.push({ id: c.args.p_chiave, persona: A.io.id, verso: c.args.p_verso, quando: c.args.p_ora_telefono, modo: 'telefono', valida: true, inCoda: true });
    }
  }
  let caricataIl = 0;

  /* -------------------------------------------------------------- caricare */
  function carica(dopo) {
    // le aziende di chi entra e gli inviti aperti (92, 20/11/2026); se non risponde si va avanti
    // con segnale debole non si resta appesi: dopo 20 secondi vale come senza rete (20/12/2026)
    return Promise.all([rpcTempo('pf_area', undefined, 20000), rpcTempo('pf_mie_aziende', undefined, 10000).catch(() => null)]).then(([r, mie]) => {
      if (!r || !r.ok) {
        if (DEMO) return mostraAccesso('Il tuo accesso a Easy non è attivo.');
        // Pro Farmer, amministratore di Easy, non ancora dentro un'azienda (100, 20/12/2026)
        if (r && r.amministratore) return schermoAmministratore();
        // l'amministratore entra solo con la verifica in due passaggi (102, 20/12/2026)
        if (r && r.serve_mfa) return schermoDuePassaggi();
        return richiesta();
      }
      // un'altra azienda (o un altro account): paghe e mese della precedente non valgono più (20/12/2026)
      if (!A || !A.azienda || !r.azienda || A.azienda.id !== r.azienda.id || A.io.id !== r.io.id) { paghe = null; datiMese = null; }
      A = r;
      A.mie = mie || { aziende: [], inviti: [], scelta: true };
      caricataIl = Date.now();
      salvaCopia();
      uniscoCoda();
      // il titolare vede l'app in italiano; il dipendente nella sua lingua
      if (linguaScelta && A.io.ruolo !== 'titolare' && LINGUA !== A.io.lingua) {
        A.io.lingua = LINGUA; rpc('pf_salva_lingua', { p_lingua: LINGUA }).catch(() => {});
      }
      linguaScelta = false;
      impostaLingua(A.io.ruolo === 'titolare' ? 'it' : (A.io.lingua || leggi('pf-lingua', null) || 'it'), A.io.ruolo !== 'titolare');
      // Pro Farmer (persona nascosta, 100) non entra negli elenchi: niente righe sue in Oggi, Mese, Excel
      if (A.persone && !A.io.pro_farmer && !A.persone.find(p => p.id === A.io.id)) A.persone.push(A.io);
      svuotaCoda();
      // in più aziende e non ancora scelta: si sceglie; un invito nuovo: si decide (o «Decido dopo»)
      if (A.mie.aziende.length > 1 && !A.mie.scelta) return schermoScegli();
      if (A.mie.inviti.length && !invitiDopo()) return schermoInviti(A.mie.inviti, true);
      if (dopo) dopo(); else disegna();
    }).catch(e => {
      if (e && e.accesso) return accessoScaduto();
      // senza rete: se l'area c'era già, si continua con quella
      if (A) { toast(L('Senza rete: vedi i dati di prima.')); disegna(); return; }
      const c = copia();
      if (c && !e.delDatabase) { A = c; uniscoCoda(); impostaLingua(A.io.ruolo === 'titolare' ? 'it' : (A.io.lingua || 'it')); toast(L('Senza rete: vedi i dati di prima.')); disegna(); return; }
      app().innerHTML = `<div class="accesso"><img class="logo" src="assets/logo-bianco.png" alt="Pro Farmer">
        <h1>${L('Non riesco a caricare')}</h1><p class="sotto">${esc(motivo(e))}</p>
        <button class="btn pieno" id="riprova">${L('Riprova')}</button></div>`;
      document.getElementById('riprova').addEventListener('click', () => carica());
    });
  }
  const aggiorna = msg => carica(() => { if (msg) toast(msg); disegna(); });

  /* ---------------------------------------------------------- disegnare */
  const ICONE = {
    home: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
    oggi: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    turni: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    ferie: '<path d="M12 3v18M5 8c2-3 12-3 14 0M5 8c0 3 3 4 7 4s7-1 7-4"/>',
    mese: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    altro: '<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>',
    timbra: '<path d="M18 11V6a2 2 0 0 0-4 0v5M14 10V4a2 2 0 0 0-4 0v6M10 10.5V6a2 2 0 0 0-4 0v8"/><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"/>',
    compiti: '<path d="M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2"/>',
    profilo: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4-6 8-6s7 2 8 6"/>'
  };
  const svg = k => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONE[k]}</svg>`;

  function voci() {
    // un'azienda può spegnere i turni (Impostazioni → Regole, 20/12/2026): la scheda sparisce per tutti
    const v = titolare() ? [['home', 'Home'], ['oggi', 'Oggi'], ['turni', 'Turni'], ['ferie', 'Ferie'], ['mese', 'Mese'], ['altro', 'Altro']]
      : [['timbra', L('Timbra')], ['turni', L('Turni')], ['ferie', L('Ferie')], ['compiti', L('Compiti')], ['profilo', L('Profilo')]];
    return conTurni() ? v : v.filter(x => x[0] !== 'turni');
  }
  function conTurni() { return !A || !A.azienda || A.azienda.usa_turni !== false; }
  // senza turni la fine del lavoro si conta dalle ore di contratto, anche se ne restano di vecchi
  const turniAttivi = () => conTurni() ? A.turni : [];
  function vistaDaHash() {
    const h = location.hash.replace('#', '').split('=')[0];
    const ok = voci().map(v => v[0]);
    if (h === 'presenze') return titolare() ? 'oggi' : 'timbra';
    if (h === 'aziende' && amministratore()) return 'aziende';
    return ok.includes(h) ? h : ok[0];
  }
  function barraDemo() {
    if (!DEMO) return '';
    const io = PFDemo.chi();
    return `<div class="barra-demo">DEMO · Sei
      <select id="demo-chi" aria-label="Chi sei nella demo">${PFDemo.persone().map(p =>
        `<option value="${p.id}"${p.id === io ? ' selected' : ''}>${esc(p.nome)}${p.ruolo === 'titolare' ? ' (titolare)' : ''}</option>`).join('')}</select>
      <button id="demo-ricomincia">Ricomincia</button></div>`;
  }

  let ultimaVista = null;
  function disegna() {
    if (!A) return;
    fermaOrologio();
    const v = vistaDaHash();
    const da = { aziende: vAziende, home: vHome, oggi: vOggi, turni: vTurni, ferie: vFerie, mese: vMese, altro: vAltro, timbra: vTimbra, compiti: vCompiti, profilo: vProfilo }[v];
    const daDecidere = titolare() ? A.assenze.filter(a => a.stato === 'chiesta').length : 0;
    const titolo = { home: '', oggi: 'Oggi', turni: L('Turni'), ferie: L('Ferie e riposi'), mese: 'Cruscotto del mese', altro: 'Impostazioni', aziende: 'Aziende di Easy',
      timbra: '', compiti: L('Compiti'), profilo: L('Profilo') }[v];
    app().className = v === 'mese' || (v === 'turni' && titolare() && (A.tipi || []).length) ? 'largo' : '';
    if (!A.attiva) {
      app().innerHTML = barraDemo() + `<div class="accesso"><img class="logo" src="assets/logo-bianco.png" alt="Pro Farmer">
        <h1>${L('Easy è in pausa')}</h1><p class="sotto">${titolare() ? 'Per la tua azienda Easy non è attiva in questo momento: scrivi a Pro Farmer (info@profarmer.it).' : L('Per la tua azienda l’app non è attiva in questo momento. Chiedi al titolare.')}</p>
        ${amministratore() ? '<button class="btn" data-az="amm-elenco">Aziende di Easy</button>' : ''}
        <button class="btn sec" data-az="esci">${L('Esci')}</button></div>`;
      return;
    }
    if (!A.azienda.nomina) { vNomina(); return; }
    app().innerHTML = barraDemo()
      + (titolo ? `<header class="testa"><h1>${titolo}</h1></header>`
        : `<header class="testa"><img class="logo" src="assets/logo-bianco.png" alt="Pro Farmer"></header>`)
      // l'entrata della pagina si anima solo cambiando pagina, non a ogni aggiornamento dei dati (20/12/2026)
      + `<main class="corpo${v !== ultimaVista ? ' entra' : ''}" id="corpo">${da()}</main>`
      + `<nav class="menu" aria-label="Menu"><div class="dentro"><img class="logo logo-menu" src="assets/logo-bianco.png" alt="">${voci().map(([k, t]) =>
        `<a href="#${k}" class="${k === v ? 'su' : ''}"${k === v ? ' aria-current="page"' : ''}>${svg(k)}${t}`
        + (k === 'ferie' && daDecidere ? `<span class="pallino">${daDecidere}</span>` : '') + '</a>').join('')}</div></nav>`;
    if (v === 'timbra') avviaOrologio();
    riempiAvvisi();
    if (v !== ultimaVista) window.scrollTo(0, 0);
    ultimaVista = v;
  }

  /* ----------------------------------------------------------------- home */
  function saluto() {
    const h = Number(Conti.roma(new Date().toISOString()).ora.slice(0, 2));
    return h < 13 ? 'Buongiorno' : h < 18 ? 'Buon pomeriggio' : 'Buonasera';
  }
  function chiDentro() {
    const oggi = Conti.oggi();
    const dip = A.persone.filter(p => p.attivo !== false);
    const dentro = dip.filter(p => Conti.dentro(A.timbrature, p.id, p));
    const assenti = dip.filter(p => assenzaDel(p.id, oggi));
    return { dip, dentro, assenti };
  }
  function assenzaDel(pid, g) {
    return A.assenze.find(a => a.persona === pid && a.stato === 'approvata' && g >= a.dal && g <= a.al && a.tipo !== 'permesso');
  }
  /* La home del titolare (3/11/2026): cosa c'è da fare adesso, poi chi è in
     stalla. Le richieste si decidono in Ferie; qui solo il richiamo. */
  function vHome() {
    const { dip, dentro, assenti } = chiDentro();
    const oggi = Conti.oggi(), adesso = Conti.roma(new Date().toISOString()).ora;
    const chieste = A.assenze.filter(a => a.stato === 'chiesta').length;
    const oltre = dentro.map(p => ({ p, o: Conti.oltre(A.timbrature, p, turniAttivi(), null, A.azienda) })).filter(x => x.o && x.o.minuti >= Conti.TOLLERANZA);
    const rit = Number(A.azienda.ritardo_minuti || 15);
    const mancano = dip.filter(p => !Conti.dentro(A.timbrature, p.id, p) && !assenzaDel(p.id, oggi)
      && !Conti.valide(A.timbrature).some(t => t.persona === p.id && Conti.roma(t.quando).giorno === oggi))
      .map(p => ({ p, u: Conti.turniDelGiorno(turniAttivi(), p.id, oggi).find(u => u.inizio) }))
      .filter(x => x.u && adesso >= piuMinuti(String(x.u.inizio).slice(0, 5), rit));
    const cose = [
      ...oltre.map(x => `<a class="riga cosa" href="#oggi"><span><b>${esc(x.p.nome)}</b> è oltre l’orario</span><span class="chip arancio">${Conti.durataTesto(x.o.minuti)}</span></a>`),
      ...mancano.map(x => `<a class="riga cosa" href="#oggi"><span><b>${esc(x.p.nome)}</b> non ha timbrato</span><span class="chip rosso">turno dalle ${String(x.u.inizio).slice(0, 5)}</span></a>`),
      amministratore() && Number(A.io.richieste_easy) ? `<a class="riga cosa" href="#aziende"><span><b>${Number(A.io.richieste_easy) === 1 ? 'Una richiesta' : A.io.richieste_easy + ' richieste'}</b> di attivazione di Easy da decidere</span><span class="chip nero">Apri</span></a>` : '',
      chieste ? `<a class="riga cosa" href="#ferie"><span><b>${chieste === 1 ? 'Una richiesta' : chieste + ' richieste'}</b> di ferie o riposo da decidere</span><span class="chip nero">Apri</span></a>` : ''
    ].filter(Boolean);
    return `<div><p class="saluto">${saluto()}, ${esc(A.io.nome)}</p><p class="sotto">${esc(A.azienda.ragione)} · ${dataLunga(oggi)}</p></div>
      ${A.io.pro_farmer ? `<div class="avviso">Sei dentro <b>${esc(A.azienda.ragione)}</b> come Pro Farmer: vedi e modifichi tutto, le modifiche restano firmate «Pro Farmer».
        <a href="#aziende">Cambia azienda</a></div>` : ''}
      <div id="avvisi-box"></div>
      <a href="#oggi" class="scheda forte cifra-stalla" style="text-decoration:none">
        <span class="sotto">Adesso in stalla</span>
        <b>${dentro.length} <small>su ${dip.length}</small></b>
        <span>${dentro.length ? dentro.map(p => esc(p.nome)).join(', ') : 'Nessuno'}</span></a>
      <h2 class="sezione">Da fare adesso</h2>
      <div class="scheda">${cose.length ? cose.join('') : '<p class="lista-vuota">Niente: tutto in ordine.</p>'}</div>
      ${assenti.length ? `<h2 class="sezione">Fuori oggi</h2><div class="scheda">${assenti.map(p =>
        `<div class="riga"><span>${esc(nome(p))}</span><span class="dx">${TIPI[assenzaDel(p.id, oggi).tipo]}</span></div>`).join('')}</div>` : ''}`;
  }
  const piuMinuti = (hm, n) => { const [h, m] = hm.split(':').map(Number); const t = Math.min(1439, h * 60 + m + n); return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`; };

  /* ------------------------------------------------------- oggi (titolare) */
  function statoPersona(p) {
    const oggi = Conti.oggi();
    const d = Conti.dentro(A.timbrature, p.id, p);
    if (d) {
      const o = Conti.oltre(A.timbrature, p, turniAttivi(), null, A.azienda);
      return `<span class="chip verde">Dentro dalle ${ora(d.quando)}</span>${o ? ` <span class="chip">${Conti.durataTesto(o.presenza)}</span>` : ''}`
        + (o && o.minuti >= Conti.TOLLERANZA ? ` <span class="chip arancio">oltre l’orario di ${Conti.durataTesto(o.minuti)}</span>` : '');
    }
    const a = assenzaDel(p.id, oggi);
    if (a) return `<span class="chip">${TIPI[a.tipo]}</span>`;
    const ultima = Conti.valide(A.timbrature).filter(t => t.persona === p.id && Conti.roma(t.quando).giorno === oggi)
      .sort((x, y) => y.quando.localeCompare(x.quando))[0];
    if (ultima) {
      const o = ultima.verso === 'uscita' ? Conti.oltre(A.timbrature, p, turniAttivi(), ultima, A.azienda) : null;
      return `<span class="chip">Uscito alle ${ora(ultima.quando)}</span>`
        + (o && o.minuti >= Conti.TOLLERANZA ? ` <span class="chip arancio">${Conti.durataTesto(o.minuti)} oltre l’orario</span>` : '');
    }
    const t = Conti.turniDelGiorno(turniAttivi(), p.id, oggi)[0];
    return t ? `<span class="chip">Turno alle ${t.inizio}</span>` : '<span class="chip">Fuori</span>';
  }
  function vOggi() {
    const oggi = Conti.oggi();
    const persone = A.persone.filter(p => p.attivo !== false);
    const di = Conti.valide(A.timbrature).length && A.timbrature.filter(t => Conti.roma(t.quando).giorno === oggi)
      .sort((x, y) => y.quando.localeCompare(x.quando));
    // la stessa soglia di «dentro»: ore di contratto + 5, non 14 ore fisse (22/12/2026)
    const mancanti = Conti.valide(A.timbrature).filter(t => t.verso === 'entrata' && (Date.now() - new Date(t.quando)) > Conti.apertaMs(persona(t.persona))
      && (Date.now() - new Date(t.quando)) < 4 * 86400e3
      && !Conti.valide(A.timbrature).some(u => u.persona === t.persona && u.quando > t.quando));
    return `<p class="sotto">${dataLunga(oggi)}</p>
      ${mancanti.map(t => `<div class="avviso rosso">${esc(nome(persona(t.persona)))} è entrato ${dataIt(Conti.roma(t.quando).giorno)} alle ${ora(t.quando)}
        e non ha timbrato l'uscita. <button class="link" data-az="correggi" data-id="${t.id}">Sistema</button></div>`).join('')}
      <div class="scheda">${persone.map(p => `<div class="persona">
        <span class="avatar${Conti.dentro(A.timbrature, p.id, p) ? ' dentro' : ''}">${iniziale(p)}</span>
        <span class="chi"><b>${esc(nome(p))}</b><span>${statoPersona(p)}</span></span>
        <span class="azioni"><button class="btn piccolo ${Conti.dentro(A.timbrature, p.id, p) ? 'sec' : ''}" data-az="timbra-per" data-id="${p.id}">
          ${Conti.dentro(A.timbrature, p.id, p) ? 'Uscita' : 'Entrata'}</button></span></div>`).join('')}</div>
      <button class="btn chiaro" data-az="timbra-per-ora">Timbra per qualcuno a un'altra ora…</button>
      <h2 class="sezione">Le timbrature di oggi</h2>
      <div class="scheda">${di && di.length ? di.map(t => rigaTimbratura(t)).join('') : '<p class="lista-vuota">Ancora nessuna.</p>'}</div>
      <p class="sotto">Tocca una timbratura per correggerla. La riga di prima resta nello storico, con il motivo.</p>`;
  }
  const MODI = { qr: 'QR', chiosco: 'tablet', titolare: 'dal titolare', correzione: 'corretta', telefono: 'suo telefono' };
  const AREE = { fuori: ' · <b style="color:var(--rosso)">fuori area</b>', imprecisa: ' · posizione imprecisa', nd: ' · posizione non data' };
  function oltreRiga(t, p) {
    if (t.verso !== 'uscita' || t.valida === false || !p) return '';
    const o = Conti.oltre(A.timbrature, p, turniAttivi(), t, A.azienda);
    return o && o.minuti >= Conti.TOLLERANZA ? ` · <b style="color:var(--arancio)">+${Conti.durataTesto(o.minuti)}</b>` : '';
  }
  /* Dal 20/12/2026: se la timbratura è arrivata al server molto dopo l'ora segnata
     (fatta senza rete, o con l'orologio del telefono spostato) il titolare lo vede. */
  function ritardo(t) {
    // dal 103 (Giulio, 20/12/2026) vale sempre l'ora del server: se la timbratura è stata fatta senza
    // rete, l'ora del telefono resta solo come nota e il titolare la rimette con «Correggi»
    if (t.ora_telefono) {
      const g = Conti.roma(t.ora_telefono).giorno;
      return ` · <b style="color:var(--arancio)">senza rete: il telefono diceva ${g === Conti.roma(t.quando).giorno ? '' : dataIt(g) + ' '}${ora(t.ora_telefono)}</b>`;
    }
    if (!t.ricevuta || t.modo !== 'telefono') return '';
    if ((new Date(t.ricevuta) - new Date(t.quando)) / 60000 <= 5) return '';
    const g = Conti.roma(t.ricevuta).giorno;
    return ` · <b style="color:var(--arancio)">arrivata ${g === Conti.roma(t.quando).giorno ? '' : 'il ' + dataIt(g) + ' '}alle ${ora(t.ricevuta)}: ora del telefono</b>`;
  }
  function rigaTimbratura(t) {
    const p = persona(t.persona);
    const vecchia = t.valida === false;
    return `<button class="riga" style="width:100%;text-align:left${vecchia ? ';opacity:.5;text-decoration:line-through' : ''}" ${vecchia ? 'disabled' : `data-az="correggi" data-id="${t.id}"`}>
      <span><b>${ora(t.quando)}</b> ${t.verso} · ${esc(p ? p.nome : '')}${t.motivo ? `<br><span class="sotto">${esc(t.motivo)}</span>` : ''}</span>
      <span class="dx">${t.pro_farmer ? 'da Pro Farmer' : (MODI[t.modo] || '')}${AREE[t.area] || ''}${ritardo(t)}${oltreRiga(t, p)}</span></button>`;
  }

  /* --------------------------------------------------------------- timbra */
  function ultimaMia() {
    return Conti.valide(A.timbrature).filter(t => t.persona === A.io.id).sort((a, b) => b.quando.localeCompare(a.quando))[0];
  }
  function vTimbra() {
    const oggi = Conti.oggi();
    const dentro = Conti.dentro(A.timbrature, A.io.id, A.io);
    const turni = Conti.turniDelGiorno(turniAttivi(), A.io.id, oggi);
    const u = ultimaMia();
    const coda = leggi(K_CODA, []).filter(c => c.tipo === 'io' && miaInCoda(c));
    const verifica = A.azienda.verifica;
    const f = Conti.foglio(A.io, A.timbrature, A.assenze, A.azienda, oggi.slice(0, 7));
    const a = assenzaDel(A.io.id, oggi);
    return `<p class="saluto">${L('Ciao {nome}', { nome: esc(A.io.nome) })}</p>
      ${dentro ? `<p class="data">${dataLunga(oggi)} · <span id="orologio">${Conti.roma(new Date().toISOString()).ora}</span></p>${contatore(dentro.quando)}`
        : `<p class="orologio" id="orologio">${Conti.roma(new Date().toISOString()).ora}</p><p class="data">${dataLunga(oggi)}</p>`}
      ${a ? `<div class="avviso">${L('Oggi: {tipo}.', { tipo: tipoT(a.tipo) })}</div>` : ''}
      <button class="btn enorme${dentro ? ' uscita' : ''}" data-az="timbra-io" data-verso="${dentro ? 'uscita' : 'entrata'}">${dentro ? L('Uscita · fine lavoro') : L('Entrata · inizio lavoro')}</button>
      <p class="sotto" style="text-align:center">${verifica !== 'nessuna' ? L('Quando premi, l’app registra dove sei solo in quel momento. Nessun tracciamento.')
        : ''}</p>
      <div id="avvisi-box"></div>
      ${coda.length ? `<div class="avviso">${L('Timbrature salvate sul telefono: {n}. Partono da sole quando torna la rete.', { n: coda.length })} ${L('Il titolare vedrà l’ora in cui le hai fatte e la confermerà lui.')}</div>` : ''}
      ${rifiutateMie().map(c => `<div class="avviso rosso">${L('Questa timbratura non è stata registrata: {verso} del {giorno} alle {ora}.', { verso: L(c.args.p_verso || ''), giorno: dataIt(Conti.roma(c.args.p_ora_telefono).giorno), ora: bdi(ora(c.args.p_ora_telefono)) })}
        <br><span class="sotto">${esc(L(c.motivo || ''))}</span><br>${L('Dillo al titolare: la segna lui.')}
        <button class="link" data-az="rifiutata-vista" data-chiave="${esc(c.args.p_chiave)}">${L('Ho capito')}</button></div>`).join('')}
      ${conTurni() ? `<div class="scheda"><h2 class="sezione" style="margin:0 0 2px">${L('Il tuo turno di oggi')}</h2>
        ${turni.length ? turni.map(t => `<div class="riga"><span>${esc(t.mansione)}${t.nota ? ` <small class="sotto">${esc(t.nota)}</small>` : ''}</span><span class="dx">${bdi(`${t.inizio}–${t.fine}`)}</span></div>`).join('')
          : `<p class="lista-vuota">${L('Oggi non hai turni.')}</p>`}</div>` : ''}
      ${(A.lavori || []).some(l => l.giorno === oggi) ? `<div class="scheda"><h2 class="sezione" style="margin:0 0 2px">${L('I lavori di oggi')}</h2>
        ${(A.lavori || []).filter(l => l.giorno === oggi).map(l => `<p class="lavoro">${esc(l.testo)}</p>`).join('')}</div>` : ''}
      <div class="scheda"><div class="riga"><span>${L('Ultima timbratura')}</span><span class="dx">${u
        ? `${Conti.roma(u.quando).giorno === oggi ? L('oggi') : dataIt(Conti.roma(u.quando).giorno)}, ${L(u.verso)} ${bdi(ora(u.quando))}` : '—'}</span></div>
        <div class="riga"><span>${L('Le tue ore del mese')}</span><span class="dx">${Conti.hhmm(f.totale.lavoro)}</span></div>
        ${miaListaGiorni(f)}</div>
      <p class="sotto">${L('Se hai sbagliato una timbratura, dillo al titolare: la corregge lui.')}</p>`;
  }
  /* I giorni del mese del dipendente (20/12/2026): le sue entrate e uscite giorno per
     giorno, così controlla da solo e chiede subito una correzione se qualcosa non va. */
  function miaListaGiorni(f) {
    const giorni = f.giorni.filter(g => g.coppie.length).reverse();
    if (!giorni.length) return '';
    return `<details class="miei-giorni"><summary class="sotto">${L('Vedi i tuoi giorni del mese')}</summary>
      ${giorni.map(g => `<div class="riga"><span>${giornoBreve(g.giorno)} ${dataIt(g.giorno)}</span>
        <span class="dx">${bdi(g.coppie.map(c => `${c.entrata || '?'}–${c.uscita || '?'}`).join(' '))}${g.mancante ? ` <b style="color:var(--rosso)">${L(g.manca === 'entrata' ? 'manca l’entrata' : 'manca l’uscita')}</b>` : g.coppie.some(c => !c.uscita) ? '' : ` · ${bdi(Conti.hhmm(g.lavoro))}`}</span></div>`).join('')}</details>`;
  }
  // il giorno abbreviato nella lingua del dipendente (tagliare le lettere rompe arabo e punjabi) (20/12/2026)
  function giornoBreve(g) {
    try { return new Intl.DateTimeFormat(LINGUA || 'it', { weekday: 'short', timeZone: 'UTC' }).format(new Date(g + 'T12:00:00Z')); }
    catch (e) { return nomeGiorno(g).slice(0, 3); }
  }
  /* Il contatore dopo l'entrata (dal 31/10/2026): da quanto si lavora, quando
     finisce il turno e, dopo, di quanto lo si è passato. */
  function contatore(dal) {
    const o = Conti.oltre(A.timbrature, A.io, turniAttivi(), null, A.azienda) || (() => {
      const durata = Conti.durataTurno(A.io, [], Conti.oggi()), f = new Date(new Date(dal).getTime() + durata * 60000);
      return { presenza: Math.floor((Date.now() - new Date(dal)) / 60000), durata, fine: f, minuti: Math.floor((Date.now() - f) / 60000) };
    })();
    const fine = o.fine.toISOString();
    const oltre = o.minuti > 0;
    // il cronometro scorre al secondo (2/11/2026): «0 min» fermo sembrava non partire
    const sec = Math.max(0, Math.floor((Date.now() - new Date(dal)) / 1000));
    const due = n => String(n).padStart(2, '0');
    return `<div class="contatore${oltre ? ' oltre' : ''}" id="contatore" data-dal="${dal}" role="timer" aria-live="off">
      <span class="etichetta">${L('Al lavoro da')}</span>
      <b class="tempo" aria-label="${Conti.durataTesto(o.presenza)}">${Math.floor(sec / 3600)}:${due(Math.floor(sec / 60) % 60)}:${due(sec % 60)}</b>
      <span class="unita">${L('ore : minuti : secondi')}</span>
      <span class="fine${oltre ? ' oltre' : ''}">${oltre ? `${L('Oltre l’orario di {durata}', { durata: bdi(Conti.durataTesto(o.minuti)) })}<br><span style="font-weight:500;color:var(--testo-2)">${L('Turno finito alle {ora}', { ora: bdi(ora(fine)) })}</span>`
        : L('Fine turno alle {ora} · turno di {durata}', { ora: bdi(ora(fine)), durata: bdi(Conti.durataTesto(o.durata).replace(' 00 min', '')) })}</span></div>`;
  }
  function avviaOrologio() {
    const passo = () => {
      const el = document.getElementById('orologio');
      if (!el) return fermaOrologio();
      el.textContent = Conti.roma(new Date().toISOString()).ora;
      const c = document.getElementById('contatore');
      if (c) c.outerHTML = contatore(c.dataset.dal);
    };
    orologio = setInterval(passo, 1000);
  }
  function fermaOrologio() { if (orologio) clearInterval(orologio); orologio = null; }

  // resta: il messaggio non si chiude da solo, serve «Chiudi» (timbratura senza rete, 22/12/2026)
  function esito(ok, titolo, testo, dopo, resta) {
    const el = document.createElement('div');
    el.className = 'esito ' + (ok ? 'ok' : 'no'); el.setAttribute('role', 'alert');
    el.innerHTML = `<div class="segno">${ok
      ? '<svg viewBox="0 0 48 48" aria-hidden="true"><path class="spunta-tratto" d="M13 25l8 8 15-17" fill="none" stroke="currentColor" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round"/></svg>'
      : '<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M24 12v15" fill="none" stroke="currentColor" stroke-width="5.5" stroke-linecap="round"/><circle cx="24" cy="35.5" r="3.2" fill="currentColor"/></svg>'}</div><h2>${esc(titolo)}</h2><p>${esc(testo)}</p>
      <button class="btn sec" style="margin-top:12px">${L('Chiudi')}</button>`;
    document.body.appendChild(el);
    if (navigator.vibrate) navigator.vibrate(ok ? 80 : [60, 60, 60]);
    const via = () => { el.remove(); if (dopo) dopo(); };
    el.querySelector('button').addEventListener('click', via);
    if (!resta) setTimeout(() => { if (el.isConnected) via(); }, ok ? 3500 : 6000);
  }

  /* ------------------------------------------------- la coda senza rete */
  /* Ogni timbratura in coda ricorda la persona (e quindi l'azienda) che l'ha fatta
     (20/11/2026): se sullo stesso telefono entra un altro, o la persona passa a
     un'altra azienda, la timbratura aspetta e non finisce nell'azienda sbagliata. */
  const miaInCoda = c => !c.persona || !!(A && A.io && c.persona === A.io.id);
  function metti(c) { const q = leggi(K_CODA, []); q.push({ ...c, persona: A && A.io ? A.io.id : null, messa: new Date().toISOString() }); scrivi(K_CODA, q); }
  /* Dal 20/12/2026: alla fine si rilegge la coda e si tolgono solo le voci partite
     o rifiutate (una timbratura fatta mentre la coda si svuotava non si perde più);
     quelle che il database rifiuta non spariscono: vanno in «pf-rifiutate» e il
     dipendente le vede in Timbra, con il motivo. Ogni chiamata ha un tempo massimo. */
  const K_RIFIUTATE = 'pf-rifiutate';
  let svuoto = false;
  function svuotaCoda() {
    const q = leggi(K_CODA, []);
    if (!A || !q.length || svuoto || navigator.onLine === false) return Promise.resolve();
    svuoto = true;
    const via = new Set(), rifiutate = [];
    let partite = 0;
    return q.reduce((p, c) => p.then(() => !miaInCoda(c) ? null : rpcTempo('pf_timbra_io', c.args, 15000)
      .then(() => { partite++; via.add(c.args.p_chiave); })
      // un fermo temporaneo dell'azienda (nomina da accettare, app non attiva) non è un rifiuto:
      // la timbratura resta in coda e riparte quando l'azienda torna attiva (20/12/2026)
      .catch(e => { if (e.delDatabase && !/nomina|non è attiva/i.test(e.message)) { via.add(c.args.p_chiave); rifiutate.push({ ...c, motivo: e.message }); } })), Promise.resolve())
      .finally(() => {
        scrivi(K_CODA, leggi(K_CODA, []).filter(c => !via.has(c.args.p_chiave)));
        if (rifiutate.length) scrivi(K_RIFIUTATE, [...leggi(K_RIFIUTATE, []), ...rifiutate]);
        svuoto = false;
        if ((partite || rifiutate.length) && A) {
          const msg = partite ? L('Partite le timbrature salvate ({n}).', { n: partite }) : null;
          // chi sta scrivendo (password, un modulo) non perde la schermata: si avvisa e basta (20/12/2026)
          const scrive = document.querySelector('.velo') || (document.activeElement && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName));
          if (scrive) { if (msg) toast(msg); } else aggiorna(msg);
        }
      });
  }
  const rifiutateMie = () => leggi(K_RIFIUTATE, []).filter(miaInCoda);
  const codaMia = () => leggi(K_CODA, []).filter(miaInCoda).length;
  window.addEventListener('online', () => { svuotaCoda(); setTimeout(() => rinfresca(true), 3000); });
  setInterval(() => svuotaCoda(), 60000);

  /* ---------------------------------------------------------------- turni */
  /* ------------------------------------------------ la settimana a griglia
     Dal 31/10/2026, sul modello del foglio «Organizzazione lavoro» di Giulio
     (che resta separato: Easy non lo importa, decisione di Giulio): una riga
     per turno-tipo (raggruppati per stalla), una colonna per giorno, più
     persone per casella; la riga Festa (riposi); i lavori del giorno; gli
     avvisi (Settimana.avvisi) e le ore di ognuno. Si riempie a mano, casella
     per casella, o copiando la settimana prima. */
  const giorniSett = () => Array.from({ length: 7 }, (_, i) => Conti.piuGiorni(settimana, i));
  const orarioTipo = y => `${y.inizio}–${y.fine}${y.inizio2 ? ` e ${y.inizio2}–${y.fine2}` : ''}`;
  function riposoDel(pid, g) {
    return A.assenze.find(a => a.persona === pid && a.stato === 'approvata' && a.tipo === 'riposo' && g >= a.dal && g <= a.al);
  }
  function inCella(tipoId, g) {
    const visti = new Map();
    A.turni.filter(u => u.tipo === tipoId && u.giorno === g).forEach(u => { if (!visti.has(u.persona)) visti.set(u.persona, u.nota || ''); });
    return [...visti].map(([id, nota]) => ({ id, nota }));
  }
  function collegati() {
    const c = { ...(A.alias || {}) };
    A.persone.forEach(p => { const k = Settimana.chiaveNome(p.nome); if (k && !c[k]) c[k] = p.id; });
    return c;
  }
  function avvisiSettimana(g7) {
    const dip = A.persone.filter(p => p.attivo !== false && p.ruolo === 'dipendente');
    const turni = A.turni.filter(u => u.tipo && g7.includes(u.giorno));
    const riposi = {};
    dip.forEach(p => { riposi[p.id] = new Set(g7.filter(g => assenzaDel(p.id, g))); });
    return Settimana.avvisi({ giorni: g7, turni, riposi, persone: dip, tipi: A.tipi });
  }
  function vSettimana() {
    const g7 = giorniSett(), oggi = Conti.oggi();
    const pubblicata = A.settimane.includes(settimana);
    const aree = [...new Set(A.tipi.map(y => y.area || ''))];
    const vuota = !A.turni.some(u => u.tipo && g7.includes(u.giorno));
    const { avvisi, ore } = avvisiSettimana(g7);
    const nomeCorto = id => esc((persona(id) || {}).nome || '?');
    const cellaHtml = (y, g) => {
      const cc = inCella(y.id, g);
      return `<td><button class="cella" data-az="cella" data-tipo="${y.id}" data-giorno="${g}" aria-label="${esc(y.nome)}, ${GIORNI[Conti.giornoSettimana(g)]}">
        ${cc.length ? cc.map(x => `<span>${nomeCorto(x.id)}${x.nota ? ` <small>${esc(x.nota)}</small>` : ''}</span>`).join('') : '<span class="vuota">+</span>'}</button></td>`;
    };
    const lavori = g => (A.lavori || []).filter(l => l.giorno === g);
    const oreRighe = Object.entries(ore).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
    return `<div class="navsett"><button data-az="sett" data-n="-7" aria-label="Settimana prima">‹</button>
        <b>${dataIt(g7[0])} – ${dataIt(g7[6])}</b><button data-az="sett" data-n="7" aria-label="Settimana dopo">›</button></div>
      <div class="riga-bottoni">${vuota ? '<button class="btn" data-az="copia-sett">Copia la settimana prima</button>' : ''}
        <button class="btn ${pubblicata ? 'chiaro' : 'sec'}" data-az="pubblica">${pubblicata ? 'Pubblicata · avvisa di nuovo' : 'Pubblica e avvisa'}</button>
        <button class="btn chiaro" data-az="tipi">I turni</button></div>
      ${avvisi.length ? `<details class="avvisi-sett"${avvisi.length <= 6 ? ' open' : ''}><summary><b>${avvisi.length} ${avvisi.length === 1 ? 'cosa da guardare' : 'cose da guardare'}</b> prima di pubblicare</summary>
        <ul>${avvisi.map(a => `<li>${esc(a.testo)}</li>`).join('')}</ul>
        <p class="sotto">Le regole sul riposo dipendono dal contratto: in caso di dubbio chiedi al consulente del lavoro.</p></details>`
        : (vuota ? '' : '<p class="sotto">Nessun problema trovato: ognuno ha un riposo, niente turni sovrapposti, almeno 11 ore di riposo di fila.</p>')}
      ${(() => {   // sul telefono un giorno alla volta (3/11/2026); dal tablet in su la griglia
        const g = g7.includes(giornoVisto) ? giornoVisto : (g7.includes(oggi) ? oggi : g7[0]);
        const riga = (az, attr, titolo, sotto, chi) => `<button class="riga-giorno" data-az="${az}" ${attr}><span><b>${titolo}</b><small>${sotto}</small></span>
          <span class="chi">${chi || '<span class="vuota">+ metti</span>'}</span></button>`;
        return `<div class="vista-giorno"><div class="giorni-scelta" role="tablist">${g7.map(x => `<button role="tab" data-az="giorno-visto" data-giorno="${x}"
            aria-selected="${x === g}" class="${x === oggi ? 'oggi' : ''}"><small>${GIORNI[Conti.giornoSettimana(x)].slice(0, 3)}</small>${Number(x.slice(8))}</button>`).join('')}</div>
          ${aree.map(ar => `${ar ? `<h2 class="sezione">${esc(ar)}</h2>` : ''}<div class="scheda">${A.tipi.filter(y => (y.area || '') === ar).map(y =>
            riga('cella', `data-tipo="${y.id}" data-giorno="${g}"`, esc(y.nome), orarioTipo(y), inCella(y.id, g).map(x => `${nomeCorto(x.id)}${x.nota ? ` <small>${esc(x.nota)}</small>` : ''}`).join(', '))).join('')}</div>`).join('')}
          <div class="scheda">${riga('cella', `data-tipo="" data-giorno="${g}"`, 'Festa', 'riposo', A.persone.filter(p => riposoDel(p.id, g)).map(p => esc(p.nome)).join(', '))}
            ${riga('lavori', `data-giorno="${g}"`, 'Lavori', 'del giorno', lavori(g).map(l => esc(l.testo)).join(' · '))}</div></div>`;
      })()}
      <div class="griglia"><table>
        <thead><tr><th></th>${g7.map(g => `<th class="${g === oggi ? 'oggi' : ''}">${GIORNI[Conti.giornoSettimana(g)].slice(0, 3)} ${g.slice(8)}</th>`).join('')}</tr></thead>
        <tbody>${aree.map(ar => `${ar ? `<tr class="area"><th colspan="8">${esc(ar)}</th></tr>` : ''}
          ${A.tipi.filter(y => (y.area || '') === ar).map(y => `<tr><th><b>${esc(y.nome)}</b><small>${orarioTipo(y)}</small></th>${g7.map(g => cellaHtml(y, g)).join('')}</tr>`).join('')}`).join('')}
          <tr class="festa"><th><b>Festa</b><small>riposo</small></th>${g7.map(g => {
            const chi = A.persone.filter(p => riposoDel(p.id, g));
            return `<td><button class="cella" data-az="cella" data-tipo="" data-giorno="${g}" aria-label="Festa, ${GIORNI[Conti.giornoSettimana(g)]}">
              ${chi.length ? chi.map(p => `<span>${esc(p.nome)}</span>`).join('') : '<span class="vuota">+</span>'}</button></td>`;
          }).join('')}</tr>
          <tr class="lavori"><th><b>Lavori</b><small>del giorno</small></th>${g7.map(g => `<td><button class="cella" data-az="lavori" data-giorno="${g}">
            ${lavori(g).length ? lavori(g).map(l => `<span class="lav">${esc(l.testo)}</span>`).join('') : '<span class="vuota">+</span>'}</button></td>`).join('')}</tr>
        </tbody></table></div>
      ${oreRighe.length ? `<h2 class="sezione">Ore di turno della settimana</h2>
        <div class="scheda ore-sett">${oreRighe.map(([id, n]) => `<div class="riga"><span>${nomeCorto(id)}</span><span class="dx"${n > 48 ? ' style="color:var(--rosso);font-weight:700"' : ''}>${Conti.hhmm(n)}</span></div>`).join('')}</div>` : ''}
      <p class="sotto">Tocca una casella per cambiare chi c'è. «Pubblica e avvisa» manda a ognuno i suoi turni e i suoi lavori.</p>`;
  }
  function foglioCella(tipoId, g) {
    const y = tipoId ? A.tipi.find(t => t.id === tipoId) : null;
    const dentro = new Map(y ? inCella(y.id, g).map(x => [x.id, x.nota]) : A.persone.filter(p => riposoDel(p.id, g)).map(p => [p.id, '']));
    const persone = A.persone.filter(p => p.attivo !== false && p.ruolo === 'dipendente');
    foglio(`${y ? y.nome : 'Festa'} · ${GIORNI[Conti.giornoSettimana(g)]} ${dataIt(g)}`, `
      ${y ? `<p class="sotto">${orarioTipo(y)}${y.area ? ' · ' + esc(y.area) : ''}</p>` : '<p class="sotto">Chi riposa questo giorno: conta come riposo nel cruscotto.</p>'}
      <div class="lista-spunte">${persone.map(p => `<div class="spunta-nota"><label class="spunta"><input type="checkbox" value="${p.id}"${dentro.has(p.id) ? ' checked' : ''}> <span>${esc(nome(p))}</span></label>
        ${y ? `<input class="nota" data-per="${p.id}" placeholder="nota" value="${esc(dentro.get(p.id) || '')}" aria-label="Nota per ${esc(p.nome)}">` : ''}</div>`).join('')}</div>
      <p class="errore" id="c-err"></p><button class="btn pieno" id="c-salva">Salva</button>`, f => {
      f.querySelector('#c-salva').addEventListener('click', () => {
        const scelti = [...f.querySelectorAll('input[type=checkbox]:checked')].map(c => ({ id: c.value,
          nota: y ? (f.querySelector(`.nota[data-per="${c.value}"]`) || {}).value || '' : '' }));
        salvaE('pf_salva_cella', { p: { giorno: g, tipo: tipoId || '', persone: scelti } }, 'Salvato.', f);
      });
    });
  }
  function foglioLavori(g) {
    const ll = (A.lavori || []).filter(l => l.giorno === g);
    foglio(`Lavori · ${GIORNI[Conti.giornoSettimana(g)]} ${dataIt(g)}`, `
      <p class="sotto">Ognuno vede i lavori dove c'è il suo nome; quelli senza nomi li vedono tutti.</p>
      ${ll.map(l => `<div class="campo"><textarea data-id="${l.id}" rows="3">${esc(l.testo)}</textarea></div>`).join('')}
      <div class="campo"><label for="l-nuovo">Un lavoro nuovo</label><textarea id="l-nuovo" rows="3" placeholder="Amrik e Jassmeet: cuccette gruppo 32"></textarea></div>
      <p class="errore" id="l-err"></p><button class="btn pieno" id="l-salva">Salva</button>`, f => {
      f.querySelector('#l-salva').addEventListener('click', async ev => {
        const c = collegati(), b = ev.currentTarget;
        if (b.disabled) return; b.disabled = true;   // un doppio tocco non crea due lavori (20/12/2026)
        try {
          for (const t of f.querySelectorAll('textarea[data-id]')) {
            const vecchio = ll.find(l => l.id === t.dataset.id);
            if (vecchio && vecchio.testo !== t.value) await rpc('pf_salva_lavoro', { p: { id: t.dataset.id, testo: t.value, persone: Settimana.nominate(t.value, c) } });
          }
          const n = f.querySelector('#l-nuovo').value;
          if (n.trim()) await rpc('pf_salva_lavoro', { p: { giorno: g, testo: n, persone: Settimana.nominate(n, c) } });
          chiudiFoglio(); aggiorna('Salvato.');
        } catch (e) { b.disabled = false; f.querySelector('#l-err').textContent = motivo(e); }
      });
    });
  }
  function foglioTipi() {
    foglio('I turni', `<p class="sotto">I turni-tipo della settimana: nome, stalla e orario. L'orario vale per i turni messi da qui in avanti.</p>
      ${A.tipi.map(y => `<div class="scheda tipo-riga" data-id="${y.id}">
        <div class="due"><div class="campo"><label for="tt-n-${y.id}">Nome</label><input id="tt-n-${y.id}" data-k="nome" value="${esc(y.nome)}"></div>
          <div class="campo"><label for="tt-a-${y.id}">Stalla</label><input id="tt-a-${y.id}" data-k="area" value="${esc(y.area || '')}"></div></div>
        <div class="orari"><input type="time" data-k="inizio" value="${y.inizio}" aria-label="Inizio"><span>–</span><input type="time" data-k="fine" value="${y.fine}" aria-label="Fine">
          <span>e poi</span><input type="time" data-k="inizio2" value="${y.inizio2 || ''}" aria-label="Inizio dopo la pausa"><span>–</span><input type="time" data-k="fine2" value="${y.fine2 || ''}" aria-label="Fine dopo la pausa"></div>
        <label class="spunta"><input type="checkbox" data-k="togli"> <span>Non lo uso più</span></label></div>`).join('')}
      <div class="scheda tipo-riga" data-id="">
        <b>+ Nuovo turno</b>
        <div class="due"><div class="campo"><label for="tt-n-nuovo">Nome</label><input id="tt-n-nuovo" data-k="nome" placeholder="Turno lungo"></div>
          <div class="campo"><label for="tt-a-nuovo">Stalla</label><input id="tt-a-nuovo" data-k="area" placeholder="Stalla nuova"></div></div>
        <div class="orari"><input type="time" data-k="inizio" aria-label="Inizio"><span>–</span><input type="time" data-k="fine" aria-label="Fine">
          <span>e poi</span><input type="time" data-k="inizio2" aria-label="Inizio dopo la pausa"><span>–</span><input type="time" data-k="fine2" aria-label="Fine dopo la pausa"></div>
        <input type="checkbox" data-k="togli" hidden></div>
      <p class="errore" id="t-err"></p><button class="btn pieno" id="t-salva">Salva</button>`, f => {
      f.querySelector('#t-salva').addEventListener('click', async ev => {
        const b = ev.currentTarget;
        if (b.disabled) return; b.disabled = true;   // un doppio tocco non crea due turni-tipo (20/12/2026)
        try {
          for (const r of f.querySelectorAll('.tipo-riga')) {
            const v = k => r.querySelector(`[data-k="${k}"]`);
            if (!r.dataset.id && !v('nome').value.trim()) continue;          // la riga nuova lasciata vuota
            await rpc('pf_salva_tipo', { p: { id: r.dataset.id, nome: v('nome').value, area: v('area').value, inizio: v('inizio').value, fine: v('fine').value,
              inizio2: v('inizio2').value, fine2: v('fine2').value, attivo: !v('togli').checked, posizione: r.dataset.id ? '' : A.tipi.length + 1 } });
          }
          chiudiFoglio(); aggiorna('Turni salvati.');
        } catch (e) { b.disabled = false; f.querySelector('#t-err').textContent = motivo(e); }
      });
    });
  }

  function vTurni() {
    if (titolare() && (A.tipi || []).length) return vSettimana();
    const g7 = Array.from({ length: 7 }, (_, i) => Conti.piuGiorni(settimana, i));
    const oggi = Conti.oggi();
    const persone = (titolare() ? A.persone.filter(p => p.attivo !== false) : [A.io]);
    const pubblicata = A.settimane.includes(settimana);
    return `<div class="navsett"><button data-az="sett" data-n="-7" aria-label="Settimana prima">‹</button>
        <b>${dataIt(g7[0])} – ${dataIt(g7[6])}</b><button data-az="sett" data-n="7" aria-label="Settimana dopo">›</button></div>
      ${titolare() ? `<div class="riga-bottoni"><button class="btn" data-az="tipi">Crea i turni della settimana</button><button class="btn sec" data-az="turno-nuovo">+ Turno</button>
        <button class="btn ${pubblicata ? 'chiaro' : 'sec'}" data-az="pubblica">${pubblicata ? 'Pubblicata · avvisa di nuovo' : 'Pubblica e avvisa'}</button></div>
        <p class="sotto">I turni «ogni settimana» si ripetono da soli. Cambia solo le eccezioni, poi premi «Pubblica»: ognuno riceve i suoi.</p>` : ''}
      <div class="scheda">${g7.map(g => {
        const righe = persone.flatMap(p => Conti.turniDelGiorno(A.turni, p.id, g).map(u => ({ p, u })));
        const ass = persone.map(p => ({ p, a: assenzaDel(p.id, g) })).filter(x => x.a);
        return `<div class="giorno-turni"><h3 class="${g === oggi ? 'oggi' : ''}"><span>${nomeGiorno(g)} ${dataIt(g)}</span>
          ${titolare() ? `<button class="link" data-az="turno-nuovo" data-giorno="${g}">+ aggiungi</button>` : ''}</h3>
          ${righe.map(({ p, u }) => `<button class="turno" ${titolare() ? `data-az="turno" data-id="${u.id}" data-giorno="${g}"` : (u.compito ? `data-az="compito" data-id="${u.compito}"` : 'disabled')}>
            <span>${titolare() ? `<b>${esc(p.nome)}</b> · ` : ''}${esc(u.mansione)}${u.nota ? ` <small>${esc(u.nota)}</small>` : ''}</span><span>${bdi(`${u.inizio}–${u.fine}`)}</span></button>`).join('')}

          ${ass.map(({ p, a }) => `<div class="turno" style="background:transparent;box-shadow:inset 0 0 0 1px var(--bordo)"><span>${titolare() ? `<b>${esc(p.nome)}</b> · ` : ''}${tipoT(a.tipo)}</span><span></span></div>`).join('')}
          ${!righe.length && !ass.length ? `<p class="lista-vuota">${L('Nessun turno.')}</p>` : ''}
          ${!titolare() ? (A.lavori || []).filter(l => l.giorno === g).map(l => `<p class="lavoro">${esc(l.testo)}</p>`).join('') : ''}</div>`;
      }).join('')}</div>`;
  }
  function foglioTurno(u, giorno) {
    const persone = A.persone.filter(p => p.attivo !== false);
    const ricorrente = u ? !u.giorno : true;
    const g = giorno || Conti.oggi();
    foglio(u ? 'Cambia il turno' : 'Nuovo turno', `
      <div class="campo"><label for="t-persona">Chi</label><select id="t-persona">${persone.map(p =>
        `<option value="${p.id}"${u && u.persona === p.id ? ' selected' : ''}>${esc(nome(p))}</option>`).join('')}</select></div>
      <div class="campo"><label for="t-mansione">Cosa</label><select id="t-mansione">${MANSIONI.map(m =>
        `<option${u && u.mansione === m ? ' selected' : ''}>${m}</option>`).join('')}${u && !MANSIONI.includes(u.mansione) ? `<option selected>${esc(u.mansione)}</option>` : ''}</select></div>
      <div class="due"><div class="campo"><label for="t-inizio">Dalle</label><input id="t-inizio" type="time" value="${u ? u.inizio || '' : '05:00'}"></div>
        <div class="campo"><label for="t-fine">Alle</label><input id="t-fine" type="time" value="${u ? u.fine || '' : '09:00'}"></div></div>
      <div class="campo"><label for="t-giorno">Il giorno</label><input id="t-giorno" type="date" value="${u && u.giorno ? u.giorno : g}"></div>
      <label class="spunta"><input type="checkbox" id="t-ogni"${ricorrente ? ' checked' : ''}> <span>Ogni settimana, questo giorno della settimana</span></label>
      ${A.mansioni.length ? `<div class="campo"><label for="t-compito">Compito del mansionario (facoltativo)</label><select id="t-compito"><option value="">—</option>${A.mansioni.map(m =>
        `<option value="${m.id}"${u && u.compito === m.id ? ' selected' : ''}>${esc(m.titolo)}</option>`).join('')}</select></div>` : ''}
      <p class="errore" id="t-err"></p>
      <button class="btn pieno" id="t-salva">Salva</button>
      ${u ? `<div class="riga-bottoni">${!u.giorno ? `<button class="btn chiaro" id="t-riposo">Solo il ${dataIt(g)}: riposo</button>` : ''}
        <button class="btn rosso" id="t-togli">${u.giorno ? 'Togli' : 'Togli da tutte le settimane'}</button></div>` : ''}`, f => {
      const val = id => f.querySelector('#' + id) && f.querySelector('#' + id).value;
      f.querySelector('#t-salva').addEventListener('click', () => {
        const giorno = val('t-giorno'); const ogni = f.querySelector('#t-ogni').checked;
        if (!val('t-inizio') || !val('t-fine')) return (f.querySelector('#t-err').textContent = 'Scrivi le ore.');
        if (!giorno) return (f.querySelector('#t-err').textContent = 'Scegli il giorno.');   // senza giorno il turno non si vedeva da nessuna parte (20/12/2026)
        const p = { id: u ? u.id : '', persona: val('t-persona'), mansione: val('t-mansione'), inizio: val('t-inizio'), fine: val('t-fine'),
          compito: val('t-compito') || '', giorno: ogni ? '' : giorno, giorno_settimana: ogni ? Conti.giornoSettimana(giorno) : '' };
        salvaE('pf_salva_turno', { p }, 'Turno salvato.', f);
      });
      const togli = f.querySelector('#t-togli');
      if (togli) togli.addEventListener('click', () => salvaE('pf_togli_turno', { p_id: u.id }, 'Turno tolto.', f));
      const riposo = f.querySelector('#t-riposo');
      if (riposo) riposo.addEventListener('click', () => salvaE('pf_salva_turno',
        { p: { persona: u.persona, giorno: g, mansione: 'riposo', inizio: '', fine: '' } }, `Il ${dataIt(g)} è di riposo.`, f));
    });
  }

  /* ---------------------------------------------------------------- ferie */
  function rigaAssenza(a, decidi) {
    const p = persona(a.persona);
    const quando = a.dal === a.al ? L('il {g}', { g: dataIt(a.dal) }) : L('dal {a} al {b}', { a: dataIt(a.dal), b: dataIt(a.al) });
    const stato = { chiesta: `<span class="chip giallo">${L('Da decidere')}</span>`, approvata: `<span class="chip verde">${L('Approvata')}</span>`,
      rifiutata: `<span class="chip rosso">${L('Non approvata')}</span>` }[a.stato] || '';
    return `<div class="riga" style="flex-wrap:wrap"><span style="flex:1;min-width:180px">${titolare() || a.persona !== A.io.id ? `<b>${esc(p ? p.nome : '')}</b> · ` : ''}
      ${tipoT(a.tipo)}${a.ore ? ` (${L('{n} ore', { n: a.ore })})` : ''} ${quando}${a.nota ? `<br><span class="sotto">${esc(a.nota)}</span>` : ''}</span>
      <span class="dx"${decidi ? ' style="flex:1 1 100%"' : ''}>${decidi ? `<span class="riga-bottoni"><button class="btn piccolo" data-az="decidi" data-id="${a.id}" data-esito="approvata">Approva</button>
        <button class="btn piccolo sec" data-az="decidi" data-id="${a.id}" data-esito="rifiutata">Rifiuta</button></span>`
        : stato + (a.persona === A.io.id && a.stato === 'chiesta' ? ` <button class="link" data-az="ritira" data-id="${a.id}">${L('Ritira')}</button>` : '')
          + (titolare() && a.stato === 'approvata' ? ` <button class="link" data-az="decidi" data-id="${a.id}" data-esito="annullata">Togli</button>` : '')}</span></div>`;
  }
  function vFerie() {
    const oggi = Conti.oggi();
    const chieste = A.assenze.filter(a => a.stato === 'chiesta');
    const prossime = A.assenze.filter(a => a.stato === 'approvata' && a.al >= oggi).sort((a, b) => a.dal.localeCompare(b.dal));
    if (titolare()) return `<button class="btn" data-az="assenza-nuova">+ Segna ferie, riposo, permesso o malattia</button>
      <h2 class="sezione">Da decidere</h2>
      <div class="scheda">${chieste.length ? chieste.map(a => rigaAssenza(a, true)).join('') : '<p class="lista-vuota">Nessuna richiesta.</p>'}</div>
      <h2 class="sezione">Chi manca nei prossimi giorni</h2>
      <div class="scheda">${prossime.length ? prossime.map(a => rigaAssenza(a)).join('') : '<p class="lista-vuota">Nessuno.</p>'}</div>`;
    const mie = A.assenze.filter(a => a.persona === A.io.id).sort((a, b) => b.dal.localeCompare(a.dal));
    const altri = prossime.filter(a => a.persona !== A.io.id);
    return `<button class="btn" data-az="assenza-nuova">${L('+ Chiedi ferie, riposo o permesso')}</button>
      <h2 class="sezione">${L('Le tue richieste')}</h2>
      <div class="scheda">${mie.length ? mie.map(a => rigaAssenza(a)).join('') : `<p class="lista-vuota">${L('Nessuna.')}</p>`}</div>
      <h2 class="sezione">${L('Chi manca nei prossimi giorni')}</h2>
      <div class="scheda">${altri.length ? altri.map(a => rigaAssenza(a)).join('') : `<p class="lista-vuota">${L('Nessuno.')}</p>`}</div>
      <p class="sotto">${L('Se stai male, avvisa il titolare: la malattia la segna lui.')}</p>`;
  }
  function foglioAssenza() {
    const tit = titolare();
    const tipi = tit ? ['ferie', 'riposo', 'permesso', 'malattia'] : ['ferie', 'riposo', 'permesso'];
    foglio(tit ? 'Segna un’assenza' : L('Chiedi ferie o riposo'), `
      ${tit ? `<div class="campo"><label for="a-persona">Chi</label><select id="a-persona">${A.persone.filter(p => p.attivo !== false).map(p =>
        `<option value="${p.id}">${esc(nome(p))}</option>`).join('')}</select></div>` : ''}
      <div class="campo"><label for="a-tipo">${L('Cosa')}</label><select id="a-tipo">${tipi.map(t => `<option value="${t}">${tipoT(t)}</option>`).join('')}</select></div>
      <div class="due"><div class="campo"><label for="a-dal">${L('Dal')}</label><input id="a-dal" type="date" value="${Conti.oggi()}"></div>
        <div class="campo"><label for="a-al">${L('Al')}</label><input id="a-al" type="date" value="${Conti.oggi()}"></div></div>
      <div class="campo nascosto" id="a-ore-c"><label for="a-ore">${L('Quante ore')}</label><input id="a-ore" type="number" inputmode="decimal" min="0.5" max="12" step="0.5" value="2"></div>
      <div class="campo"><label for="a-nota">${L('Una nota (facoltativa)')}</label><input id="a-nota" maxlength="300"></div>
      <p class="errore" id="a-err"></p>
      <button class="btn pieno" id="a-salva">${tit ? 'Salva' : L('Manda la richiesta')}</button>
      ${tit ? '' : `<p class="sotto">${L('Il titolare la approva o la rifiuta, e ti arriva la notifica.')}</p>`}`, f => {
      const tipo = f.querySelector('#a-tipo');
      tipo.addEventListener('change', () => f.querySelector('#a-ore-c').classList.toggle('nascosto', tipo.value !== 'permesso'));
      const dal = f.querySelector('#a-dal'), al = f.querySelector('#a-al');
      dal.addEventListener('change', () => { if (al.value < dal.value) al.value = dal.value; });
      f.querySelector('#a-salva').addEventListener('click', () => {
        if (al.value < dal.value) return (f.querySelector('#a-err').textContent = L('Il giorno di fine viene prima dell’inizio.'));
        const oreP = Number(String(f.querySelector('#a-ore').value).replace(',', '.'));
        if (tipo.value === 'permesso' && !(oreP >= 0.5 && oreP <= 12)) return (f.querySelector('#a-err').textContent = L('Le ore di permesso vanno da 0,5 a 12.'));
        const p = { tipo: tipo.value, dal: dal.value, al: al.value, nota: f.querySelector('#a-nota').value,
          ore: tipo.value === 'permesso' ? f.querySelector('#a-ore').value : '' };
        if (tit) p.persona = f.querySelector('#a-persona').value;
        salvaE('pf_chiedi_assenza', { p }, tit ? 'Segnata.' : L('Richiesta mandata al titolare.'), f);
      });
    });
  }

  /* ----------------------------------------------------------------- mese */
  function datiPerMese() {
    // l'area copre il mese in corso e quello prima; per i più vecchi chiede pf_mese
    const primo = Conti.piuGiorni(Conti.oggi().slice(0, 7) + '-01', -1).slice(0, 7);
    if (mese >= primo) return Promise.resolve({ timbrature: A.timbrature, assenze: A.assenze });
    if (datiMese && datiMese.mese === mese) return Promise.resolve(datiMese);
    return rpc('pf_mese', { p_mese: mese + '-01' }).then(r => (datiMese = { mese, ...r }));
  }
  function fogli(d) {
    // il titolare compare solo se timbra anche lui
    const timbra = p => d.timbrature.some(t => t.persona === p.id && t.quando.slice(0, 7) >= Conti.piuGiorni(mese + '-01', -1).slice(0, 7));
    const persone = A.persone.filter(p => (p.ruolo === 'dipendente' && p.attivo !== false) || timbra(p));
    return persone.map(p => Conti.foglio(p, d.timbrature, d.assenze, A.azienda, mese));
  }
  const euro = n => n.toLocaleString('it-IT', { style: 'currency', currency: 'EUR', useGrouping: 'always' });
  const caricaPaghe = () => paghe ? Promise.resolve(paghe) : rpc('pf_paghe').then(r => (paghe = r || {})).catch(() => ({}));
  /* Il cruscotto del mese (dal 31/10/2026, solo il titolare): per ognuno le ore
     lavorate, il netto (ore × paga oraria netta, straordinari compresi alla
     stessa paga) e i riposi, dichiarati o senza timbrature. */
  function cruscotto(ff, pp) {
    const oggi = Conti.oggi();
    const righe = ff.map(f => {
      const paga = pp[f.persona.id] != null ? Number(pp[f.persona.id]) : null;
      const dal = f.persona.dal || '';
      const al = f.persona.al || '9999';   // dopo la fine del contratto non si contano (20/12/2026)
      const senza = f.giorni.filter(g => g.giorno < oggi && g.giorno >= dal && g.giorno <= al && !g.coppie.length && !g.causale).length;
      return { f, paga, netto: paga == null ? null : Math.round(f.totale.lavoro * paga * 100) / 100,
        dichiarati: f.totale.riposo, senza, ferie: f.totale.ferie, malattia: f.totale.malattia };
    });
    const tot = k => righe.reduce((n, r) => n + (r[k] || 0), 0);
    const ore = ff.reduce((n, f) => n + f.totale.lavoro, 0);
    const manca = righe.filter(r => r.paga == null);
    return `<div class="cruscotto">
        <div class="cifra"><span>Ore lavorate</span><b>${Conti.hhmm(ore)}</b></div>
        <div class="cifra forte"><span>Netto da pagare</span><b>${euro(tot('netto'))}</b></div>
        <div class="cifra"><span>Riposi</span><b>${tot('dichiarati') + tot('senza')}</b><small>${tot('dichiarati')} dichiarat${tot('dichiarati') === 1 ? 'o' : 'i'} · ${tot('senza')} senza timbrature</small></div>
      </div>
      <div class="scheda scorre"><table class="tab-tabella">
        <tr><th>Persona</th><th>Ore</th><th>Paga</th><th>Netto</th><th><abbr title="Riposi: dichiarati + senza timbrature">Riposi</abbr></th></tr>
        ${righe.map((r, i) => `<tr class="tocca" data-az="dettaglio" data-i="${i}" tabindex="0"><td><b>${esc(r.f.persona.nome)}</b></td>
          <td>${Conti.hhmm(r.f.totale.lavoro)}</td>
          <td>${r.paga == null ? `<button class="link" data-az="paga" data-id="${r.f.persona.id}">metti</button>` : euro(r.paga) + '/h'}</td>
          <td><b>${r.netto == null ? '—' : euro(r.netto)}</b></td>
          <td><b>${r.dichiarati + r.senza}</b>${r.dichiarati + r.senza ? `<br><span class="sotto" style="white-space:nowrap">${r.dichiarati} + ${r.senza}</span>` : ''}</td></tr>`).join('')}
        <tr class="totale"><td><b>Totale</b></td><td><b>${Conti.hhmm(ore)}</b></td><td></td><td><b>${euro(tot('netto'))}</b></td><td><b>${tot('dichiarati') + tot('senza')}</b></td></tr>
      </table></div>
      ${manca.length ? `<p class="sotto">Manca la paga oraria di ${manca.map(r => esc(r.f.persona.nome)).join(', ')}: la metti nella sua scheda (Altro → Persone) o con «metti».</p>` : ''}
      <p class="sotto">Netto = ore lavorate del mese × paga oraria netta, straordinari compresi alla stessa paga. Riposi: dichiarati + senza timbrature. «Senza timbrature» sono i giorni passati
        in cui non ha timbrato e non aveva ferie, riposo o malattia. Questa pagina la vedi solo tu: i dipendenti non vedono la paga.</p>
      <h2 class="sezione">Ore, straordinari e assenze</h2>`;
  }
  function foglioPaga(pid) {
    const p = persona(pid);
    foglio(`La paga di ${p.nome}`, `<div class="campo"><label for="g-paga">Paga oraria netta, € all’ora</label>
        <input id="g-paga" type="text" inputmode="decimal" autocomplete="off" value="${paghe && paghe[pid] != null ? String(paghe[pid]).replace('.', ',') : ''}" placeholder="8,00"></div>
      <p class="sotto">La vedi solo tu, nel cruscotto del mese.</p><p class="errore" id="g-err"></p><button class="btn pieno" id="g-salva">Salva</button>`, f => {
      f.querySelector('#g-salva').addEventListener('click', ev => {
        const b = ev.currentTarget; if (b.disabled) return; b.disabled = true;   // niente doppio tocco (22/12/2026)
        salvaPaga(pid, f.querySelector('#g-paga').value).then(() => { chiudiFoglio(); toast('Paga salvata.'); disegna(); })
          .catch(e => { b.disabled = false; f.querySelector('#g-err').textContent = motivo(e); });
      });
    });
  }
  function salvaPaga(pid, v) {
    const n = String(v).trim() === '' ? null : Number(String(v).trim().replace('€', '').replace(',', '.'));
    if (n != null && !(n >= 0 && n <= 500)) return Promise.reject(Object.assign(new Error('La paga oraria va da 0 a 500 €.'), { delDatabase: true }));
    return rpc('pf_salva_paga', { p_persona: pid, p_paga: n }).then(() => { paghe = { ...(paghe || {}) }; if (n == null) delete paghe[pid]; else paghe[pid] = n; });
  }
  function vMese() {
    setTimeout(() => Promise.all([datiPerMese(), caricaPaghe()]).then(([d, pp]) => {
      const el = document.getElementById('mese-dati'); if (!el) return;
      const ff = fogli(d);
      const soglia = Number(A.azienda.soglia_straordinari_mese || 0);
      el.innerHTML = cruscotto(ff, pp) + `<div class="scheda scorre"><table class="tab-tabella">
        <tr><th>Persona</th><th>Ore</th><th><abbr title="Straordinari">Str.</abbr></th><th>Ferie</th><th><abbr title="Riposi">Rip.</abbr></th><th><abbr title="Malattia">Mal.</abbr></th></tr>
        ${ff.map((f, i) => `<tr class="tocca" data-az="dettaglio" data-i="${i}" tabindex="0"><td><b>${esc(f.persona.nome)}</b>${f.totale.mancanti ? ' <span class="chip rosso">!</span>' : ''}</td>
          <td>${Conti.hhmm(f.totale.lavoro)}</td><td${soglia && f.totale.straordinario > soglia ? ' style="color:var(--rosso);font-weight:700"' : ''}>${Conti.hhmm(f.totale.straordinario)}</td>
          <td>${f.totale.ferie}</td><td>${f.totale.riposo}</td><td>${f.totale.malattia}</td></tr>`).join('')}</table></div>
        ${ff.some(f => f.totale.mancanti) ? '<p class="sotto"><span class="chip rosso">!</span> manca qualche uscita: tocca la persona per vedere i giorni.</p>' : ''}
        ${ff.filter(f => soglia && f.totale.straordinario > soglia).map(f => `<div class="avviso">${esc(f.persona.nome)} ha ${Conti.hhmm(f.totale.straordinario)} di straordinari, oltre la soglia di ${soglia} ore.</div>`).join('')}
        <div class="riga-bottoni"><button class="btn" data-az="excel">Excel per il consulente</button><button class="btn sec" data-az="stampa">Stampa o PDF</button></div>
        <p class="sotto">Ferie, riposi e malattia sono in giorni; ore e straordinari in ore e minuti. Le pause: ${A.azienda.pausa_minuti
          ? `${A.azienda.pausa_minuti} minuti tolti oltre le ${A.azienda.pausa_dopo_ore} ore nel giorno` : 'nessuna pausa tolta'} (si cambia in Impostazioni).</p>`;
      el._fogli = ff;
    }).catch(e => { const el = document.getElementById('mese-dati'); if (el) el.innerHTML = `<p class="errore">${esc(motivo(e))}</p>`; }), 0);
    const [a, m] = mese.split('-').map(Number);
    const chieste = A.assenze.filter(x => x.stato === 'chiesta');
    return `<div class="navsett"><button data-az="mese" data-n="-1" aria-label="Mese prima">‹</button>
        <b>${MESI[m - 1]} ${a}</b><button data-az="mese" data-n="1" aria-label="Mese dopo"${mese >= Conti.oggi().slice(0, 7) ? ' disabled style="opacity:.4"' : ''}>›</button></div>
      ${chieste.length ? `<a class="avviso" href="#ferie" style="display:block;text-decoration:none;color:inherit">${chieste.length === 1 ? 'Una richiesta' : chieste.length + ' richieste'} di ferie o riposo da decidere: le trovi in <b>Ferie</b>.</a>` : ''}
      <div id="mese-dati"><p class="lista-vuota">Conto le ore…</p></div>`;
  }
  function dettaglio(f) {
    const righe = f.giorni.filter(g => g.coppie.length || g.causale);
    foglio(`${nome(f.persona)} · ${MESI[Number(mese.slice(5)) - 1]}`, `
      <div class="scorre"><table class="tab-tabella"><tr><th>Giorno</th><th>Orari</th><th>Ore</th><th>Str.</th></tr>
      ${righe.map(g => `<tr><td>${GIORNI[Conti.giornoSettimana(g.giorno)].slice(0, 3)} ${dataIt(g.giorno)}</td>
        <td>${g.causale && g.causale !== 'ordinario' && !g.coppie.length ? TIPI[g.causale] : g.coppie.map(c => `${c.entrata || '<b style="color:var(--rosso)">?</b>'}–${c.uscita || '<b style="color:var(--rosso)">?</b>'}`).join(' ')}${g.coppie.some(c => c.telefono) ? ' <span style="color:var(--arancio)">senza rete</span>' : ''}</td>
        <td>${Conti.hhmm(g.lavoro)}</td><td>${g.straordinario ? Conti.hhmm(g.straordinario) : ''}</td></tr>`).join('')
        || '<tr><td colspan="4" class="lista-vuota">Niente in questo mese.</td></tr>'}</table></div>
      <p class="sotto">Per correggere un orario: Oggi → tocca la timbratura, oppure «Timbra per qualcuno a un'altra ora».</p>`);
  }
  /* Nell'Excel le ore sono in ore e minuti (formato [h]:mm), al minuto (22/12/2026): con due
     decimali 7:20 diventava 7,33 e la somma della colonna non tornava col riepilogo (219,90 su 220). */
  const due = n => Math.round(n * 60) / 60;
  const COLONNE_ORE = ['Ore lavorate', 'Pausa tolta', 'Ordinario', 'Straordinario', 'Permesso (ore)', 'Permessi (ore)'];
  function foglioOre(X, righe) {
    const ws = X.utils.json_to_sheet(righe);
    if (!ws['!ref']) return ws;
    const r = X.utils.decode_range(ws['!ref']);
    for (let c = r.s.c; c <= r.e.c; c++) {
      const h = ws[X.utils.encode_cell({ r: 0, c })];
      if (!h || !COLONNE_ORE.includes(h.v)) continue;
      for (let i = 1; i <= r.e.r; i++) {
        const x = ws[X.utils.encode_cell({ r: i, c })];
        if (x && x.t === 'n') { x.v = Math.round(x.v * 60) / 1440; x.z = '[h]:mm'; }
      }
    }
    return ws;
  }
  function righeExcel(f) {
    return f.giorni.map(g => ({
      Giorno: g.giorno.split('-').reverse().join('/'), 'Giorno della settimana': GIORNI[Conti.giornoSettimana(g.giorno)],
      'Entrate e uscite': g.coppie.map(c => `${c.entrata || '?'}-${c.uscita || '?'}`).join(' '),
      'Ore lavorate': due(g.lavoro), 'Pausa tolta': due(g.pausa), Ordinario: due(g.ordinario), Straordinario: due(g.straordinario),
      Causale: g.causale ? TIPI[g.causale] || 'Ordinario' : '', 'Permesso (ore)': g.permesso ? due(g.permesso) : '',
      Note: [g.mancante ? (g.manca === 'entrata' ? 'Entrata mancante' : 'Uscita mancante') : '',
        g.coppie.some(c => c.telefono) ? 'Timbratura fatta senza rete' : ''].filter(Boolean).join('; ')
    }));
  }
  function excel(ff) {
    caricaLib(LIB.xlsx, 'XLSX').then(X => {
      const wb = X.utils.book_new();
      const riep = ff.map(f => ({ Persona: nome(f.persona), 'Orario di contratto (ore/giorno)': f.persona.ore_giorno,
        'Giorni di presenza': f.totale.presenze, 'Ore lavorate': due(f.totale.lavoro), Ordinario: due(f.totale.ordinario),
        Straordinario: due(f.totale.straordinario), 'Ferie (giorni)': f.totale.ferie, 'Riposi (giorni)': f.totale.riposo,
        'Malattia (giorni)': f.totale.malattia, 'Permessi (ore)': due(f.totale.permesso), 'Giorni con timbratura mancante': f.totale.mancanti }));
      X.utils.book_append_sheet(wb, foglioOre(X, riep), 'Riepilogo');
      ff.forEach(f => X.utils.book_append_sheet(wb, foglioOre(X, righeExcel(f)),nome(f.persona).replace(/[\\/?*[\]:]/g, '').slice(0, 31) || 'Persona'));
      X.writeFile(wb, `Presenze ${A.azienda.ragione} ${mese}.xlsx`.replace(/[\\/:*?"<>|]/g, ''));
    }).catch(e => toast(e.message));
  }
  function stampa(ff) {
    const [a, m] = mese.split('-').map(Number);
    const el = document.getElementById('stampa');
    el.innerHTML = `<div style="font-family:Inter,Arial,sans-serif;color:#000;padding:10mm">
      <h1 style="font-size:20pt;margin:0">Presenze di ${MESI[m - 1]} ${a}</h1><p style="margin:4px 0 14px">${esc(A.azienda.ragione)}</p>
      <table style="width:100%;border-collapse:collapse;font-size:10pt" border="1" cellpadding="5"><tr><th align="left">Persona</th><th>Presenze</th><th>Ore</th><th>Ordinario</th><th>Straord.</th><th>Ferie</th><th>Riposi</th><th>Malattia</th><th>Permessi h</th></tr>
      ${ff.map(f => `<tr><td>${esc(nome(f.persona))}</td><td align="right">${f.totale.presenze}</td><td align="right">${Conti.hhmm(f.totale.lavoro)}</td>
        <td align="right">${Conti.hhmm(f.totale.ordinario)}</td><td align="right">${Conti.hhmm(f.totale.straordinario)}</td><td align="right">${f.totale.ferie}</td>
        <td align="right">${f.totale.riposo}</td><td align="right">${f.totale.malattia}</td><td align="right">${f.totale.permesso || ''}</td></tr>`).join('')}</table>
      ${ff.map(f => `<h2 style="font-size:13pt;margin:18px 0 6px;break-before:page">${esc(nome(f.persona))}</h2>
        <table style="width:100%;border-collapse:collapse;font-size:9pt" border="1" cellpadding="3"><tr><th align="left">Giorno</th><th align="left">Entrate e uscite</th><th>Ore</th><th>Straord.</th><th align="left">Causale</th></tr>
        ${righeExcel(f).map(r => `<tr><td>${r.Giorno} ${r['Giorno della settimana'].slice(0, 3)}</td><td>${r['Entrate e uscite']}</td><td align="right">${Conti.hhmm(r['Ore lavorate'])}</td>
          <td align="right">${r.Straordinario ? Conti.hhmm(r.Straordinario) : ''}</td><td>${r.Causale}${r.Note ? ' · ' + r.Note : ''}</td></tr>`).join('')}</table>`).join('')}
      <p style="font-size:8pt;margin-top:14px">Fatto con Easy di Pro Farmer · presenze e turni. Le correzioni del titolare restano nello storico dell'app.</p></div>`;
    setTimeout(() => window.print(), 50);
  }

  /* ---------------------------------------------------- altro (titolare) */
  /* ------------------------------------------- l'amministrazione di Easy
     Dal 3/11/2026 dentro Easy, per l'amministratore (l'account Pieve
     Ecoenergia), non più in Riposa Pro: le richieste di chi ha creato
     l'account (abilita, collegando il cliente piùLact, o rifiuta col motivo),
     le aziende con il piano, l'attivazione a mano. Dal 20/12/2026 (Giulio) l'amministratore
     è Pro Farmer e con «Entra» lavora in ogni azienda come il titolare (100). */
  const PIANI = { regalo: 'Regalo piùLact', abbonamento: 'Abbonamento', prova: 'Prova 60 giorni' };
  const STATI_APP = { attivo: 'Attiva', sospeso: 'Sospesa', chiuso: 'Chiusa' };
  let amm = null;   // { richieste, aziende, clienti }
  function vAziende() {
    setTimeout(() => caricaAziende().then(() => { const el = document.getElementById('aziende-dati'); if (el) el.innerHTML = disegnaAziende(); })
      .catch(e => { const el = document.getElementById('aziende-dati'); if (el) el.innerHTML = `<p class="errore">${esc(motivo(e))}</p>`; }), 0);
    return `<p class="sotto"><a href="#altro">‹ Impostazioni</a></p>
      <button class="btn" data-az="attiva-azienda">+ Attiva Easy per un’azienda</button>
      <div id="aziende-dati">${amm ? disegnaAziende() : '<p class="lista-vuota">Carico le aziende…</p>'}</div>`;
  }
  // Pro Farmer senza un'azienda scelta: l'elenco delle aziende con «Entra»
  // il codice dell'app di autenticazione per l'amministratore di Easy (102): senza, niente dati delle aziende
  async function schermoDuePassaggi() {
    fermaOrologio();
    app().className = '';
    app().innerHTML = `<div class="accesso"><img class="logo" src="assets/logo-bianco.png" alt="Pro Farmer">
      <h1>Verifica in due passaggi</h1><p class="sotto">Un momento…</p></div>`;
    const au = collegamento().auth;
    let fattore = null, collega = null;
    try {
      const { data: fat, error } = await au.mfa.listFactors(); if (error) throw error;
      fattore = (fat && fat.totp || []).find(x => x.status === 'verified') || null;
      if (!fattore) {
        // se la pagina si ricarica dopo aver inquadrato il QR, si riusa lo stesso (resta solo in questa
        // scheda del browser): la voce già nell'app di autenticazione continua a valere (20/12/2026)
        let salvato = null; try { salvato = JSON.parse(sessionStorage.getItem('pf-mfa') || 'null'); } catch (e) {}
        const aperti = (fat && fat.all || []).filter(x => x.status !== 'verified');
        if (salvato && aperti.some(x => x.id === salvato.id)) collega = salvato;
        else {
          // nessun telefono collegato: si tolgono i tentativi lasciati a metà e se ne crea uno nuovo col QR
          for (const x of aperti) await au.mfa.unenroll({ factorId: x.id });
          const { data, error: e2 } = await au.mfa.enroll({ factorType: 'totp', issuer: 'Easy Pro Farmer', friendlyName: 'Easy ' + new Date().toISOString().slice(0, 16) });
          if (e2) throw e2;
          collega = data;
          try { sessionStorage.setItem('pf-mfa', JSON.stringify({ id: data.id, totp: { qr_code: data.totp.qr_code, secret: data.totp.secret } })); } catch (e) {}
        }
      }
    } catch (e) {
      app().innerHTML = `<div class="accesso"><img class="logo" src="assets/logo-bianco.png" alt="Pro Farmer">
        <h1>Verifica in due passaggi</h1><p class="errore">${esc(motivo(e))}</p>
        <button class="btn pieno" id="mfa-riprova">Riprova</button><button class="btn sec" data-az="esci">Esci</button></div>`;
      document.getElementById('mfa-riprova').addEventListener('click', schermoDuePassaggi);
      return;
    }
    const segreto = collega ? String(collega.totp.secret || '').replace(/(.{4})/g, '$1 ').trim() : '';
    app().innerHTML = `<div class="accesso"><img class="logo" src="assets/logo-bianco.png" alt="Pro Farmer">
      <h1>${collega ? 'Collega il telefono' : 'Verifica in due passaggi'}</h1>
      ${collega ? `<p class="sotto">Questo account vede tutte le aziende di Easy, quindi oltre alla password serve il telefono.</p>
        <ol class="passi"><li>Apri Google Authenticator (o Microsoft Authenticator) sul telefono e tocca «+».</li>
        <li>Scegli «Scansiona un codice QR» e inquadra il quadrato qui sotto.</li>
        <li>Scrivi qui le 6 cifre che compaiono sotto «Easy Pro Farmer».</li></ol>
        <div class="mfa-qr"><img src="${esc(collega.totp.qr_code)}" alt="Codice QR da inquadrare con l’app di autenticazione" width="200" height="200"></div>
        <details class="mfa-chiave"><summary>Non riesci a inquadrarlo? Scrivi la chiave a mano</summary><code>${esc(segreto)}</code></details>`
      : `<p class="sotto">Scrivi le 6 cifre che l’app di autenticazione mostra adesso sotto «Easy Pro Farmer».</p>`}
      <form id="f-mfa"><input id="mfa-codice" inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="123456" aria-label="Codice di 6 cifre" required>
      <p class="errore" id="mfa-err"></p><button class="btn pieno" type="submit">${collega ? 'Collega e entra' : 'Conferma'}</button></form>
      <button class="btn sec" data-az="esci">Esci</button></div>`;
    const f = document.getElementById('f-mfa');
    f.addEventListener('submit', async ev => {
      ev.preventDefault();
      const err = document.getElementById('mfa-err'), b = f.querySelector('.btn'), codice = document.getElementById('mfa-codice').value.replace(/\D/g, '');
      const testo = b.textContent;
      err.textContent = ''; b.disabled = true; b.textContent = 'Controllo…';
      try {
        const { error } = await au.mfa.challengeAndVerify({ factorId: (collega || fattore).id, code: codice }); if (error) throw error;
        if (collega) toast('Telefono collegato.');
        try { sessionStorage.removeItem('pf-mfa'); } catch (e) {}
        carica();
      } catch (e) {
        b.disabled = false; b.textContent = testo;
        err.textContent = /invalid|code|verif/i.test(e.message || '') ? 'Codice sbagliato o scaduto: scrivi quello che vedi adesso.' : motivo(e);
      }
    });
    if (!collega) document.getElementById('mfa-codice').focus();
  }
  function schermoAmministratore() {
    fermaOrologio();
    app().className = '';
    app().innerHTML = `<div class="accesso"><img class="logo" src="assets/logo-bianco.png" alt="Pro Farmer">
      <h1>Aziende di Easy</h1><p class="sotto">Scegli l’azienda in cui entrare. Vedi e modifichi tutto come il titolare; le modifiche restano firmate «Pro Farmer».</p>
      <div id="amm-elenco"><p class="lista-vuota">Carico le aziende…</p></div>
      <button class="btn sec" data-az="esci">Esci</button></div>`;
    rpc('pf_gestione').then(az => {
      const el = document.getElementById('amm-elenco'); if (!el) return;
      el.innerHTML = (az || []).map(a => `<button class="btn chiaro pieno" data-az="entra-azienda" data-id="${a.id}" style="margin-bottom:8px">${esc(a.ragione)}${a.comune ? ' · ' + esc(a.comune) : ''}</button>`).join('')
        || '<p class="lista-vuota">Ancora nessuna azienda.</p>';
    }).catch(e => { const el = document.getElementById('amm-elenco'); if (el) el.innerHTML = `<p class="errore">${esc(motivo(e))}</p>`; });
  }
  function caricaAziende() {
    return Promise.all([rpc('pf_richieste_gestione'), rpc('pf_gestione'), rpc('pf_clienti_piulact')])
      .then(([richieste, aziende, clienti]) => { amm = { richieste: richieste || [], aziende: aziende || [], clienti: clienti || [] }; });
  }
  const sceltaCliente = (id, nome, vuoto) => `<select id="${id}" name="${nome}"><option value="">${vuoto}</option>${amm.clienti.map(c =>
    `<option value="${c.id}">${esc(c.ragione)}${c.comune ? ' · ' + esc(c.comune) : ''}</option>`).join('')}</select>`;
  function disegnaAziende() {
    const attesa = amm.richieste.filter(r => r.stato === 'in_attesa'), decise = amm.richieste.filter(r => r.stato !== 'in_attesa');
    const richiesta = r => {
      const c = r.cliente;
      return `<div class="scheda" style="display:flex;flex-direction:column;gap:8px">
        <div class="riga" style="border:0;padding:0"><b>${esc(r.ragione)}</b><span class="chip giallo">da decidere</span></div>
        <p class="sotto">${esc(r.nome)} ${esc(r.cognome || '')} · <a href="mailto:${esc(r.email)}">${esc(r.email)}</a>${r.telefono ? ` · <a href="tel:${esc(r.telefono)}">${esc(r.telefono)}</a>` : ''}<br>
          P.IVA ${esc(r.piva)} · ${esc([r.comune, r.provincia].filter(Boolean).join(' '))} · chiesta il ${dataIt(Conti.roma(r.creata).giorno)}</p>
        ${r.nota ? `<p class="sotto">«${esc(r.nota)}»</p>` : ''}
        ${c ? `<div class="avviso" style="border-color:var(--verde)">✓ Cliente piùLact: <b>${esc(c.ragione)}</b>${c.comune ? ' · ' + esc(c.comune) : ''}${c.venditore ? ' · segue ' + esc(c.venditore) : ''}${c.ha_app ? ' · <b>ha già Easy</b>' : ''}</div>`
          : `<div class="avviso">Questa P.IVA non è fra i clienti piùLact. Se lo è, scegli il cliente qui sotto; se no puoi abilitarla lo stesso.</div>
            <div class="campo"><label for="rc-${r.id}">Cliente piùLact</label>${sceltaCliente('rc-' + r.id, 'cliente', '— Non è fra i clienti —')}</div>`}
        ${r.azienda_esiste ? '<p class="errore">C’è già un’azienda con questa P.IVA in Easy: rifiuta e fai aggiungere la persona dal suo titolare.</p>' : ''}
        <div class="campo"><label for="rm-${r.id}">Motivo, se la rifiuti (lo legge chi ha chiesto)</label><input id="rm-${r.id}" placeholder="Per esempio: non risulta cliente piùLact"></div>
        <p class="errore" id="re-${r.id}"></p>
        <div class="riga-bottoni"><button class="btn" data-az="abilita" data-id="${r.id}" data-cliente="${c ? c.id : ''}">Abilita e manda l’e-mail</button>
          <button class="btn sec" data-az="rifiuta" data-id="${r.id}">Rifiuta</button></div></div>`;
    };
    const azienda = a => {
      const b = a.abbonamento || {}, t = (a.titolari || [])[0] || {};
      return `<div class="scheda" style="display:flex;flex-direction:column;gap:8px">
        <div class="riga" style="border:0;padding:0"><b>${esc(a.ragione)}</b><span class="chip${b.stato === 'attivo' ? ' verde' : ''}">${esc(PIANI[b.piano] || '—')} · ${esc(STATI_APP[b.stato] || 'senza piano')}</span></div>
        <p class="sotto">${esc([a.comune, a.provincia].filter(Boolean).join(' '))}${a.cliente_id ? ' · cliente piùLact' : ''} · ${a.persone} ${a.persone === 1 ? 'persona' : 'persone'} · ultimo uso ${a.ultimo_uso ? dataIt(Conti.roma(a.ultimo_uso).giorno) : 'mai'}<br>
          Titolare: ${esc(t.nome || '—')} · ${esc(t.email || '')} · ${t.invitato ? 'accesso mandato il ' + dataIt(Conti.roma(t.invitato).giorno) : 'accesso da mandare'}
          · ${a.nomina ? 'nomina accettata il ' + dataIt(Conti.roma(a.nomina.il).giorno) : '<b>nomina da accettare</b>'}</p>
        ${b.id ? `<details><summary class="sotto">Cambia il piano</summary><form class="campo" data-piano="${b.id}" novalidate style="gap:10px;margin-top:8px">
          <div class="due"><div class="campo"><label>Piano</label><select name="piano">${Object.entries(PIANI).map(([k, n]) => `<option value="${k}"${b.piano === k ? ' selected' : ''}>${n}</option>`).join('')}</select></div>
            <div class="campo"><label>Stato</label><select name="stato">${Object.entries(STATI_APP).map(([k, n]) => `<option value="${k}"${b.stato === k ? ' selected' : ''}>${n}</option>`).join('')}</select></div></div>
          <div class="due"><div class="campo"><label>Fino al (vuoto = senza scadenza)</label><input type="date" name="fino_al" value="${esc(b.fino_al || '')}"></div>
            <div class="campo"><label>Prezzo al mese (€)</label><input type="number" step="0.01" min="0" name="prezzo_mese" value="${esc(b.prezzo_mese ?? '')}"></div></div>
          <div class="campo"><label>Nota</label><input name="nota" value="${esc(b.nota || '')}"></div>
          <p class="errore"></p><button class="btn">Salva il piano</button></form></details>` : ''}
        ${A && A.azienda && A.azienda.id === a.id ? '<p class="sotto"><b>Sei dentro questa azienda.</b></p>'
          : `<button class="btn" data-az="entra-azienda" data-id="${a.id}">Entra in questa azienda</button>`}
        ${t.id ? `<button class="btn sec" data-az="invita-titolare" data-id="${t.id}">${t.invitato ? 'Rimanda l’accesso al titolare' : 'Manda l’accesso al titolare'}</button>` : ''}</div>`;
    };
    return `<h2 class="sezione">Richieste da decidere${attesa.length ? ` · ${attesa.length}` : ''}</h2>
      ${attesa.length ? attesa.map(richiesta).join('') : '<div class="scheda"><p class="lista-vuota">Nessuna richiesta da decidere.</p></div>'}
      <h2 class="sezione">Aziende con Easy · ${amm.aziende.length}</h2>
      ${amm.aziende.map(azienda).join('') || '<div class="scheda"><p class="lista-vuota">Ancora nessuna.</p></div>'}
      ${decise.length ? `<h2 class="sezione">Richieste decise (ultimi 60 giorni)</h2><div class="scheda">${decise.slice(0, 15).map(r =>
        `<div class="riga"><span><b>${esc(r.ragione)}</b><br><span class="sotto">${esc(r.nome)} ${esc(r.cognome || '')} · ${esc(r.email)}${r.motivo ? ' · ' + esc(r.motivo) : ''}</span></span>
          <span class="chip${r.stato === 'abilitata' ? ' verde' : ' rosso'}">${r.stato === 'abilitata' ? 'abilitata' : 'rifiutata'} il ${dataIt(Conti.roma(r.decisa).giorno)}</span></div>`).join('')}</div>` : ''}
      <p class="sotto">Con «Entra» vedi e modifichi l’azienda come il suo titolare; le modifiche restano firmate «Pro Farmer».</p>`;
  }
  function invitaTitolare(id) {
    return collegamento().functions.invoke('pf-invita', { body: { id } }).then(({ data, error }) => !error && !!(data && data.ok)).catch(() => false);
  }
  const ricaricaAziende = msg => caricaAziende().then(() => rpc('pf_area')).then(r => { if (r && r.ok) A.io.richieste_easy = r.io.richieste_easy; disegna(); if (msg) toast(msg); })
    .catch(e => toast(motivo(e)));
  function abilita(b) {
    const id = b.dataset.id, sel = document.getElementById('rc-' + id), err = document.getElementById('re-' + id);
    const cliente = b.dataset.cliente || (sel && sel.value) || null;
    if (!cliente && !confirm('Non l’hai collegata a un cliente piùLact. La abiliti lo stesso?')) return;
    b.disabled = true; b.textContent = 'Abilito…';
    rpc('pf_abilita_richiesta', { p_id: id, p_cliente: cliente })
      .then(d => invitaTitolare(d.titolare).then(ok => ricaricaAziende(ok ? 'Abilitata: e-mail mandata al titolare.' : 'Abilitata. L’e-mail non è partita: usa «Manda l’accesso al titolare».')))
      .catch(e => { b.disabled = false; b.textContent = 'Abilita e manda l’e-mail'; err.textContent = 'Non abilitata: ' + motivo(e); });
  }
  function rifiuta(b) {
    const id = b.dataset.id, m = document.getElementById('rm-' + id), err = document.getElementById('re-' + id);
    const testo = m.value.trim();
    if (testo.length < 3) { m.focus(); err.textContent = 'Scrivi il motivo: lo legge chi ha chiesto.'; return; }
    b.disabled = true; b.textContent = 'Rifiuto…';
    rpc('pf_rifiuta_richiesta', { p_id: id, p_motivo: testo })
      .then(() => collegamento().functions.invoke('pf-invita', { body: { richiesta: id } }).then(({ data }) => data && data.ok, () => false))
      .then(ok => ricaricaAziende(ok ? 'Rifiutata: e-mail mandata con il motivo.' : 'Rifiutata. L’e-mail non è partita: il motivo lo vede comunque nell’app.'))
      .catch(e => { b.disabled = false; b.textContent = 'Rifiuta'; err.textContent = 'Non rifiutata: ' + motivo(e); });
  }
  function foglioAttiva() {
    const cl = amm ? amm.clienti : [];
    foglio('Attiva Easy per un’azienda', `
      <div class="campo"><label for="na-cliente">Cliente piùLact</label><select id="na-cliente"><option value="">— Azienda nuova, non cliente —</option>${cl.map(c =>
        `<option value="${c.id}">${esc(c.ragione)}${c.comune ? ' · ' + esc(c.comune) : ''}</option>`).join('')}</select></div>
      <div class="campo"><label for="na-piano">Piano</label><select id="na-piano">${Object.entries(PIANI).map(([k, n]) => `<option value="${k}">${n}</option>`).join('')}</select></div>
      <div class="campo"><label for="na-email">E-mail del titolare</label><input id="na-email" type="email" inputmode="email" autocapitalize="off"></div>
      <div class="due"><div class="campo"><label for="na-nome">Nome</label><input id="na-nome"></div><div class="campo"><label for="na-cognome">Cognome</label><input id="na-cognome"></div></div>
      <div id="na-nuova" class="campo" style="gap:10px">
        <div class="campo"><label for="na-ragione">Ragione sociale</label><input id="na-ragione"></div>
        <div class="due"><div class="campo"><label for="na-piva">P.IVA</label><input id="na-piva" inputmode="numeric"></div>
          <div class="campo"><label for="na-prov">Provincia (sigla)</label><input id="na-prov" maxlength="2" autocapitalize="characters"></div></div>
        <div class="campo"><label for="na-comune">Comune</label><input id="na-comune"></div></div>
      <div class="due"><div class="campo"><label for="na-prezzo">Prezzo al mese (€)</label><input id="na-prezzo" type="number" step="0.01" min="0"></div>
        <div class="campo"><label for="na-fino">Fino al (facoltativo)</label><input id="na-fino" type="date"></div></div>
      <div class="campo"><label for="na-nota">Nota</label><input id="na-nota"></div>
      <label class="spunta"><input type="checkbox" id="na-invita" checked> <span>Manda subito al titolare l’e-mail con l’accesso</span></label>
      <p class="errore" id="na-err"></p><button class="btn pieno" id="na-salva">Attiva</button>`, f => {
      const q = id => f.querySelector('#' + id);
      const campi = () => { q('na-nuova').hidden = !!q('na-cliente').value; if (q('na-cliente').value) q('na-piano').value = 'regalo'; else if (q('na-piano').value === 'regalo') q('na-piano').value = 'prova'; };
      q('na-cliente').addEventListener('change', campi); campi();
      q('na-salva').addEventListener('click', ev => {
        const d = { cliente_id: q('na-cliente').value, piano: q('na-piano').value, email: q('na-email').value.trim(), nome: q('na-nome').value.trim(), cognome: q('na-cognome').value.trim(),
          ragione: q('na-ragione').value.trim(), piva: q('na-piva').value.trim(), comune: q('na-comune').value.trim(), provincia: q('na-prov').value.trim(),
          prezzo_mese: q('na-prezzo').value, fino_al: q('na-fino').value, nota: q('na-nota').value.trim() };
        const err = t => { q('na-err').textContent = t; };
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d.email)) return err('Serve l’e-mail del titolare.');
        if (!d.cliente_id && d.piano === 'regalo') return err('Il regalo è per i clienti piùLact: scegli il cliente, o un altro piano.');
        if (!d.cliente_id && d.ragione.length < 2) return err('Scrivi la ragione sociale dell’azienda.');
        const b = ev.currentTarget; b.disabled = true; b.textContent = 'Attivo…';
        rpc('pf_attiva', { p: d })
          .then(r => q('na-invita').checked ? invitaTitolare(r.titolare).then(ok => ok ? 'Easy attivata, accesso mandato al titolare.' : 'Easy attivata. L’e-mail non è partita: usa «Manda l’accesso al titolare».') : 'Easy attivata.')
          .then(m => { chiudiFoglio(); ricaricaAziende(m); })
          .catch(e => { b.disabled = false; b.textContent = 'Attiva'; err('Non attivata: ' + motivo(e)); });
      });
    });
  }
  document.addEventListener('submit', ev => {
    const f = ev.target.closest('form[data-piano]'); if (!f) return;
    ev.preventDefault();
    const d = Object.fromEntries(new FormData(f)), b = f.querySelector('.btn'), err = f.querySelector('.errore');
    b.disabled = true; b.textContent = 'Salvo…';
    rpc('pf_cambia_abbonamento', { p: { id: f.dataset.piano, ...d } }).then(() => ricaricaAziende('Piano salvato.'))
      .catch(e => { b.disabled = false; b.textContent = 'Salva il piano'; err.textContent = 'Non salvato: ' + motivo(e); });
  });

  // le modifiche fatte da Pro Farmer, come promette la nomina v7 (102, 20/12/2026): il titolare le vede qui
  const COSE_PF = { pf_persone: 'scheda di una persona', pf_aziende: 'regole dell’azienda', pf_timbrature: 'timbratura',
    pf_assenze: 'ferie o riposo', pf_turni: 'turno', pf_turni_tipo: 'turno-tipo', pf_lavori: 'lavoro del giorno', pf_mansioni: 'compito',
    pf_paghe: 'paga oraria', pf_settimane: 'settimana pubblicata', pf_telefoni: 'telefono', pf_posizioni_consultate: 'consultazione della posizione',
    pf_punti: 'punto di timbratura' };
  const AZIONI_PF = { insert: 'aggiunta', update: 'cambiata', delete: 'tolta' };
  function modifichePf() {
    const m = A.modifiche_pf || [];
    if (!m.length || A.io.pro_farmer) return '';
    return `<details class="scheda"><summary><b>Modifiche di Pro Farmer · ${m.length}</b> <span class="sotto">ultimi 90 giorni</span></summary>
      ${m.slice(0, 60).map(x => { const r = Conti.roma(x.quando), p = x.persona ? persona(x.persona) : null;
        return `<div class="riga"><span>${esc(COSE_PF[x.cosa] || x.cosa)} ${esc(AZIONI_PF[x.azione] || x.azione)}${p ? ' · ' + esc(nome(p)) : ''}</span>
          <span class="dx">${dataIt(r.giorno)} ${r.ora}</span></div>`; }).join('')}</details>`;
  }
  function vAltro() {
    const persone = A.persone;
    const nr = Number(A.io.richieste_easy || 0);
    return `${amministratore() ? `<h2 class="sezione">Amministrazione di Easy</h2>
      <a class="scheda riga cosa" href="#aziende" style="border:0"><span><b>Aziende di Easy</b><br><span class="sotto">Richieste di attivazione, aziende e piani</span></span>
        <span class="dx">${nr ? `<span class="chip arancio">${nr} da decidere</span>` : '›'}</span></a>` : ''}
      ${modifichePf()}
      <h2 class="sezione">Persone</h2>
      <div class="scheda">${persone.map(p => `<button class="persona" style="width:100%;text-align:left" data-az="persona" data-id="${p.id}">
        <span class="avatar">${iniziale(p)}</span><span class="chi"><b>${esc(nome(p))}${p.attivo === false ? ' · non più attivo' : ''}</b>
        <span>${p.ruolo === 'titolare' ? 'Titolare' : 'Dipendente'} · ${p.ore_giorno} ore al giorno${!p.email ? ' · senza e-mail' : p.legato ? ' · è entrato' : p.rifiutato ? ' · <span style="color:var(--arancio)">ha detto che non è la sua azienda: controlla l’e-mail</span>' : p.invitato ? ' · accesso mandato, deve ancora entrare' : ' · accesso da mandare'}</span></span></button>`).join('')}
        <button class="btn sec pieno" style="margin-top:10px" data-az="persona">+ Aggiungi una persona</button></div>
      <h2 class="sezione">Mansionario</h2>
      <div class="scheda">${A.mansioni.map(m => `<button class="riga" style="width:100%;text-align:left" data-az="mansione" data-id="${m.id}">
        <span><b>${esc(m.titolo)}</b><br><span class="sotto">${m.persone.length ? m.persone.map(id => esc((persona(id) || {}).nome || '')).join(', ') : 'Tutti'}</span></span><span class="dx">›</span></button>`).join('')
        || '<p class="lista-vuota">Nessun compito scritto.</p>'}
        <button class="btn sec pieno" style="margin-top:10px" data-az="mansione">+ Scrivi un compito</button></div>
      <h2 class="sezione">Regole del foglio ore</h2>
      <div class="scheda"><div class="riga"><span>Pausa</span><span class="dx">${A.azienda.pausa_minuti ? `${A.azienda.pausa_minuti} min oltre ${A.azienda.pausa_dopo_ore} ore` : 'nessuna'}</span></div>
        ${conTurni() ? `<div class="riga"><span>Promemoria a chi non timbra</span><span class="dx">${A.azienda.ritardo_minuti} min dopo l’inizio del turno</span></div>` : ''}
        <div class="riga"><span>Avviso straordinari</span><span class="dx">oltre ${A.azienda.soglia_straordinari_mese} ore al mese</span></div>
        <div class="riga"><span>Controllo quando si timbra dal telefono</span><span class="dx">${{ posizione: 'registra la posizione di quel momento', nessuna: 'nessuno' }[A.azienda.verifica] || 'registra la posizione di quel momento'}</span></div>
        <button class="btn sec pieno" style="margin-top:10px" data-az="regole">Cambia le regole</button></div>
      <h2 class="sezione">Documenti</h2>
      <div class="scheda">
        <div class="riga"><span>Nomina di Pro Farmer a responsabile del trattamento</span><span class="dx">${A.azienda.nomina
          ? `accettata il ${dataIt(Conti.roma(A.azienda.nomina.il).giorno)}` : ''}</span></div>
        <div class="riga-bottoni" style="margin:8px 0 12px"><button class="btn sec piccolo" data-az="doc-nomina">Leggi o stampa</button></div>
        <div class="riga"><span>Informativa per i dipendenti, già compilata con i dati dell'azienda</span><span class="dx"></span></div>
        <p class="sotto" style="margin:6px 0 8px">Stampala, aggiungi il contatto di riferimento e falla firmare per presa visione. Va data prima di cominciare a timbrare.</p>
        <div class="riga-bottoni"><button class="btn sec piccolo" data-az="doc-informativa">Leggi o stampa</button></div>
      </div>
      ${vProfilo()}`;
  }
  function foglioPersona(p) {
    const tit = p && p.ruolo === 'titolare';
    foglio(p ? nome(p) : 'Nuova persona', `
      <div class="due"><div class="campo"><label for="p-nome">Nome</label><input id="p-nome" value="${esc(p ? p.nome : '')}" autocomplete="off"></div>
        <div class="campo"><label for="p-cognome">Cognome</label><input id="p-cognome" value="${esc(p ? p.cognome : '')}" autocomplete="off"></div></div>
      <div class="campo"><label for="p-email">E-mail (per timbrare dal suo telefono)</label>
        <input id="p-email" type="email" inputmode="email" autocapitalize="off" value="${esc(p ? p.email || '' : '')}"></div>
      ${tit ? '' : `<div class="due"><div class="campo"><label for="p-naz">Nazionalità</label><select id="p-naz"><option value="">—</option>${Lingue.NAZIONI.map(([n]) =>
        `<option${p && p.nazionalita === n ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select></div>
        <div class="campo"><label for="p-lingua">Lingua dell’app</label><select id="p-lingua">${Lingue.ELENCO.map(l =>
          `<option value="${l.id}"${(p && p.lingua || 'it') === l.id ? ' selected' : ''}>${esc(l.nome)}</option>`).join('')}</select></div></div>`}
      <div class="campo"><label for="p-ore">Orario di contratto, ore al giorno</label><input id="p-ore" type="number" inputmode="decimal" min="0" max="16" step="0.5" value="${p ? p.ore_giorno : 9}"></div>
      ${p ? `<div class="campo"><label for="p-paga">Paga oraria netta, € all’ora (la vedi solo tu, nel cruscotto)</label>
        <input id="p-paga" type="text" inputmode="decimal" autocomplete="off" value="${paghe && paghe[p.id] != null ? String(paghe[p.id]).replace('.', ',') : ''}" placeholder="8,00"></div>` : ''}
      ${p && !tit && p.id !== A.io.id ? `<label class="spunta"><input type="checkbox" id="p-attivo"${p.attivo !== false ? ' checked' : ''}> <span>Lavora ancora qui (togli la spunta quando smette: le sue ore restano)</span></label>` : ''}
      <p class="errore" id="p-err"></p>
      <button class="btn pieno" id="p-salva">Salva</button>
      ${p ? `${p.email && p.id !== A.io.id ? `<div class="riga-bottoni"><button class="btn sec" id="p-invita">${p.invitato ? 'Rimanda l’accesso' : 'Manda l’accesso'}</button></div>` : ''}
        ${p.email && p.id !== A.io.id ? `<p class="sotto">${p.invitato ? 'Accesso mandato: entra con la sua e-mail e sceglie la sua password, poi timbra dal suo telefono.'
          : 'Manda l’accesso: gli arriva un’e-mail, entra con la sua e-mail, sceglie la password e timbra dal suo telefono.'}</p>` : ''}` : ''}`, f => {
      const naz = f.querySelector('#p-naz'), lin = f.querySelector('#p-lingua');
      if (naz) naz.addEventListener('change', () => { const l = Lingue.daNazione(naz.value); if (l) lin.value = l; });
      const campoPaga = f.querySelector('#p-paga');
      if (campoPaga && !paghe) caricaPaghe().then(pp => { if (pp[p.id] != null && !campoPaga.value) campoPaga.value = String(pp[p.id]).replace('.', ','); });
      f.querySelector('#p-salva').addEventListener('click', async () => {
        const att = f.querySelector('#p-attivo');
        if (campoPaga && campoPaga.value.trim().replace(',', '.') !== String(paghe && paghe[p.id] != null ? paghe[p.id] : '')) {
          try { await salvaPaga(p.id, campoPaga.value); } catch (e) { f.querySelector('#p-err').textContent = motivo(e); return; }
        }
        salvaE('pf_salva_persona', { p: { id: p ? p.id : '', nome: f.querySelector('#p-nome').value, cognome: f.querySelector('#p-cognome').value,
          email: f.querySelector('#p-email').value, ore_giorno: f.querySelector('#p-ore').value, attivo: att ? att.checked : undefined,
          ...(naz ? { nazionalita: naz.value, lingua: lin.value } : {}) } },
          p ? 'Salvato.' : f.querySelector('#p-email').value.trim() ? 'Aggiunto. Ora apri la sua scheda e tocca «Manda l’accesso».' : 'Aggiunto. Ora mettigli l’e-mail e mandagli l’accesso.', f);
      });
      const inv = f.querySelector('#p-invita'); if (inv) inv.addEventListener('click', () => invita(p, inv));
    });
  }
  function invita(p, b) {
    if (DEMO) return toast('Nella demo l’e-mail non parte.');
    b.disabled = true; b.textContent = 'Mando…';
    collegamento().functions.invoke('pf-invita', { body: { id: p.id } }).then(({ data, error }) => {
      if (error || !data || !data.ok) { b.disabled = false; b.textContent = 'Riprova'; return toast((data && data.motivo) || 'E-mail non partita: riprova.'); }
      chiudiFoglio(); aggiorna(`Accesso mandato a ${p.email}.`);
    });
  }
  function foglioRegole() {
    const z = A.azienda;
    foglio('Regole del foglio ore', `
      <div class="due"><div class="campo"><label for="r-pmin">Pausa da togliere (minuti)</label><input id="r-pmin" type="number" inputmode="numeric" min="0" max="120" value="${z.pausa_minuti}"></div>
        <div class="campo"><label for="r-pdopo">…oltre queste ore nel giorno</label><input id="r-pdopo" type="number" inputmode="decimal" min="0" max="16" step="0.5" value="${z.pausa_dopo_ore}"></div></div>
      <div class="campo"><label for="r-rit">Promemoria a chi non ha timbrato, minuti dopo l’inizio del turno</label><input id="r-rit" type="number" inputmode="numeric" min="5" max="240" value="${z.ritardo_minuti}"></div>
      <div class="campo"><label for="r-soglia">Avviso se gli straordinari del mese superano (ore)</label><input id="r-soglia" type="number" inputmode="numeric" min="0" max="200" value="${z.soglia_straordinari_mese}"></div>
      <div class="campo"><label for="r-turni">I turni</label><select id="r-turni">
        <option value="true"${conTurni() ? ' selected' : ''}>usa i turni della settimana</option>
        <option value="false"${conTurni() ? '' : ' selected'}>niente turni: si timbra e basta</option></select></div>
      <p class="sotto">Senza turni sparisce la scheda «Turni» per tutti e la fine del lavoro si conta dalle ore di contratto di ognuno.</p>
      <div class="campo"><label for="r-ver">Quando si timbra dal telefono</label><select id="r-ver">
        <option value="posizione"${(z.verifica || 'posizione') === 'posizione' ? ' selected' : ''}>registra la posizione di quel momento</option>
        <option value="nessuna"${z.verifica === 'nessuna' ? ' selected' : ''}>non usare la posizione</option></select></div>
      <p class="sotto">La posizione si legge solo quando si timbra e va in un registro a parte: si cancella dopo 30 giorni. La guardi solo in casi straordinari,
        dalla timbratura in «Oggi» → «Vedi la posizione», scrivendo il motivo; ogni consultazione resta registrata.</p>
      <button class="btn pieno" id="r-salva">Salva</button>`, f => {
      f.querySelector('#r-salva').addEventListener('click', () => salvaE('pf_salva_regole', { p: {
        pausa_minuti: f.querySelector('#r-pmin').value, pausa_dopo_ore: f.querySelector('#r-pdopo').value,
        ritardo_minuti: f.querySelector('#r-rit').value, soglia_straordinari_mese: f.querySelector('#r-soglia').value,
        verifica: f.querySelector('#r-ver').value, usa_turni: f.querySelector('#r-turni').value === 'true' } }, 'Regole salvate.', f));
    });
  }
  function foglioMansione(m) {
    foglio(m ? m.titolo : 'Nuovo compito', `
      <div class="campo"><label for="m-titolo">Il compito</label><input id="m-titolo" value="${esc(m ? m.titolo : '')}" placeholder="Pulizia cuccette"></div>
      <div class="campo"><label for="m-istr">Come si fa</label><textarea id="m-istr" placeholder="Per esempio: piùLact 0,5 kg a cuccetta, un giorno sì e uno no.">${esc(m ? m.istruzioni : '')}</textarea></div>
      <p class="sotto">Chi lo fa (nessuna spunta = tutti)</p>
      ${A.persone.filter(p => p.attivo !== false && p.ruolo === 'dipendente').map(p => `<label class="spunta"><input type="checkbox" value="${p.id}"
        ${m && m.persone.includes(p.id) ? ' checked' : ''}> <span>${esc(nome(p))}</span></label>`).join('')}
      <button class="btn pieno" id="m-salva">Salva</button>${m ? '<button class="btn chiaro" id="m-togli">Togli il compito</button>' : ''}`, f => {
      f.querySelector('#m-salva').addEventListener('click', () => salvaE('pf_salva_mansione', { p: { id: m ? m.id : '',
        titolo: f.querySelector('#m-titolo').value, istruzioni: f.querySelector('#m-istr').value,
        persone: [...f.querySelectorAll('input[type=checkbox]:checked')].map(x => x.value) } }, 'Salvato.', f));
      const t = f.querySelector('#m-togli'); if (t) t.addEventListener('click', () => salvaE('pf_salva_mansione', { p: { id: m.id, togli: true } }, 'Tolto.', f));
    });
  }

  /* --------------------------- la timbratura dal proprio account (30/10/2026)
     Il dipendente entra con la sua e-mail e la sua password (lo invita il
     titolare) e preme «Entrata» / «Uscita». Il controllo lo sceglie il titolare:
     la posizione solo in quel momento o niente. */
  /* La posizione di adesso (dal 7/11/2026 la migliore di qualche secondo): sotto i
     capannoni la prima lettura è spesso imprecisa di centinaia di metri e il GPS
     migliora in pochi secondi. Si ascolta al massimo 8 secondi, o finché la
     precisione scende a 30 m, poi si smette: niente posizione in continuo. */
  function posizioneOra(secondi = 8) {
    if (DEMO) return Promise.resolve({ lat: 45.2, lon: 10.0, precisione: 15 });
    if (!navigator.geolocation) return Promise.resolve(null);
    return new Promise(ok => {
      let meglio = null, finito = false, id = null;
      const fine = () => { if (finito) return; finito = true; if (id != null) navigator.geolocation.clearWatch(id); ok(meglio); };
      id = navigator.geolocation.watchPosition(p => {
        if (!meglio || p.coords.accuracy < meglio.precisione) meglio = { lat: p.coords.latitude, lon: p.coords.longitude, precisione: p.coords.accuracy };
        if (meglio.precisione <= 30) fine();
      }, () => fine(), { enableHighAccuracy: true, timeout: secondi * 1000, maximumAge: 0 });
      setTimeout(fine, secondi * 1000);
    });
  }

  function timbraIo(verso) {
    const v = A.azienda.verifica === 'nessuna' ? 'nessuna' : 'posizione';   // il QR non c'è più (2/11/2026)
    const quando = new Date().toISOString(), chiave = nuovaChiave();
    const b = document.querySelector('[data-az="timbra-io"]'); if (b) { b.disabled = true; b.textContent = v === 'posizione' ? L('Controllo la posizione…') : L('Un attimo…'); }
    (v === 'posizione' ? posizioneOra() : Promise.resolve(null)).then(pos => {
      const args = { p_verso: verso, p_ora_telefono: quando, p_chiave: chiave, p_codice: null,
        p_lat: pos ? pos.lat : null, p_lon: pos ? pos.lon : null, p_precisione: pos ? pos.precisione : null };
      /* Se sul telefono ci sono timbrature non ancora partite, prima partono quelle:
         un'uscita non deve arrivare prima dell'entrata rimasta in coda (22/12/2026).
         Se la coda non si svuota, anche questa va in coda, dietro alle altre. */
      const prima = codaMia() ? svuotaCoda().then(() => codaMia()) : Promise.resolve(0);
      prima.then(resta => {
        if (resta) return Promise.reject(new Error('coda'));
        // con la rete vale l'ora del server; quella del telefono solo per la coda senza rete (20/12/2026)
        return rpcTempo('pf_timbra_io', { ...args, p_ora_telefono: null }, 12000);
      }).then(r => {
        // dal 7/11/2026 niente dentro / fuori: la posizione va nel registro di 30 giorni (55)
        const nota = r.area === 'nd' ? ' ' + L('Segnata senza posizione: dai il permesso della posizione all’app.') : '';
        esito(true, r.verso === 'entrata' ? L('Entrata') : L('Uscita'), L(r.gia ? 'Era già segnata alle {ora}.' : 'Alle {ora}.', { ora: ora(r.quando) }) + nota);
        aggiorna();
      }).catch(e => {
        if (e.delDatabase) { esito(false, L('Non segnata'), L(e.message)); disegna(); return; }
        metti({ tipo: 'io', args });
        A.timbrature.push({ id: chiave, persona: A.io.id, verso, quando, modo: 'telefono', valida: true, inCoda: true });
        salvaCopia();
        /* dal 103 (Giulio, 20/12/2026) il dipendente non sceglie l'ora: arriva con l'ora d'arrivo e
           il titolare vede anche quella del telefono e la conferma. Una frase sola, che resta finché
           non si tocca «Chiudi» (22/12/2026: prima due frasi in contraddizione, chiuse dopo 3,5 s). */
        esito(true, L('Salvata sul telefono'), L('Sei senza rete. La timbratura è salvata sul telefono e parte da sola appena torna il segnale. Il titolare vedrà che l’hai fatta alle {ora} e confermerà lui l’ora.', { ora: ora(quando) }), null, true);
        disegna();
        if (e.message === 'coda') setTimeout(() => svuotaCoda(), 2000);
      });
    });
  }

  /* -------------------------------------- la nomina e i documenti (30/10/2026) */
  function vNomina() {
    app().className = '';
    if (A.io.pro_farmer) {   // Pro Farmer non accetta la nomina al posto del titolare
      app().innerHTML = `<div class="accesso"><img class="logo" src="assets/logo-bianco.png" alt="Pro Farmer">
        <h1>Nomina da accettare</h1><p class="sotto">Il titolare di ${esc(A.azienda.ragione)} deve ancora accettare la nomina: finché non lo fa, l’azienda non lavora.</p>
        ${A.mie.aziende.length > 1 ? '<button class="btn" data-az="cambia-azienda">Cambia azienda</button>' : ''}
        <button class="btn sec" data-az="amm-elenco">Aziende di Easy</button>
        <button class="btn sec" data-az="esci">Esci</button></div>`;
      return;
    }
    if (!titolare()) {
      app().innerHTML = barraDemo() + `<div class="accesso"><img class="logo" src="assets/logo-bianco.png" alt="Pro Farmer">
        <h1>${L('Quasi pronta')}</h1><p class="sotto">${L('Il titolare di {azienda} deve ancora completare l’attivazione di Easy. Appena l’ha fatto, riapri l’app.', { azienda: esc(A.azienda.ragione) })}</p>
        <button class="btn sec" data-az="esci">${L('Esci')}</button></div>`;
      return;
    }
    app().innerHTML = barraDemo() + `<header class="testa"><img class="logo" src="assets/logo-bianco.png" alt="Pro Farmer"></header>
      <main class="corpo" style="padding-bottom:32px">
        <p class="saluto">Prima di cominciare</p>
        <p class="sotto">${esc(A.azienda.ragione)} è il titolare dei dati dei suoi dipendenti; Pro Farmer li tratta per suo conto,
          come responsabile del trattamento. Per questo serve la nomina (art. 28 GDPR). In breve:</p>
        <div class="scheda"><ul class="punti">
          <li>Pro Farmer usa i dati <b>solo per far funzionare l'app</b>, mai per altri scopi.</li>
          <li><b>Pro Farmer può vedere e correggere i dati</b> della tua azienda in Easy, per assistenza e manutenzione: ogni sua modifica resta firmata «Pro Farmer».</li>
          <li>Niente dati biometrici, niente posizione in continuo; i dati stanno in Unione europea.</li>
          <li>A te tocca dare l'informativa ai dipendenti: il modello pronto è in Impostazioni → Documenti.</li>
          <li>Puoi esportare tutto quando vuoi; alla fine del servizio hai 30 giorni per scaricare i dati.</li>
        </ul></div>
        <button class="btn chiaro" data-az="doc-nomina">Leggi tutto il testo</button>
        <label class="spunta"><input type="checkbox" id="nomina-ok"> <span>Ho letto la nomina e la accetto per ${esc(A.azienda.ragione)}.</span></label>
        <p class="errore" id="nomina-err"></p>
        <button class="btn pieno" data-az="accetta-nomina">Accetto e comincio</button>
        <button class="btn sec" data-az="esci">Esci</button>
      </main>`;
  }
  function documento(html, titolo) {
    foglio(titolo, `<div class="doc">${html}</div><button class="btn sec pieno" data-az="stampa-doc">Stampa o salva in PDF</button>`);
    documento.ultimo = html;
  }
  function stampaDoc(html) {
    document.getElementById('stampa').innerHTML = `<div class="doc doc-stampa">${html}</div>`;
    setTimeout(() => window.print(), 60);
  }

  /* ------------------------------------------------------ compiti, profilo */
  function vCompiti() {
    return A.mansioni.length ? A.mansioni.map(m => `<div class="scheda"><h2 style="font-size:18px;font-weight:800">${esc(m.titolo)}</h2>
      <p style="white-space:pre-line;margin-top:6px;color:var(--testo-2)">${esc(m.istruzioni)}</p></div>`).join('')
      : `<p class="lista-vuota">${L('Il titolare non ha ancora scritto i compiti.')}</p>`;
  }
  /* Il tema (2/11/2026): scuro (com'era), chiaro, o come il telefono. Resta sul
     telefono (localStorage), lo applica anche index.html prima di disegnare. */
  function temaScelto() { try { return localStorage.getItem('pf-tema') || 'scuro'; } catch (e) { return 'scuro'; } }
  function applicaTema(t) {
    try { localStorage.setItem('pf-tema', t); } catch (e) {}
    const c = t === 'auto' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'chiaro' : 'scuro') : t;
    document.documentElement.setAttribute('data-tema', c);
    const m = document.querySelector('meta[name="theme-color"]'); if (m) m.setAttribute('content', c === 'chiaro' ? '#F5F2EC' : '#242320');
  }
  matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => { if (temaScelto() === 'auto') applicaTema('auto'); });
  function vProfilo() {
    return `<h2 class="sezione">${L('Il tuo profilo')}</h2>
      <div class="scheda"><div class="riga"><span>${esc(nome(A.io))}</span><span class="dx">${A.io.ruolo === 'titolare' ? L('Titolare') : L('Dipendente')}</span></div>
        <div class="riga"><span>${L('Azienda')}</span><span class="dx">${esc(A.azienda.ragione)}</span></div>
        ${(A.mie && A.mie.aziende.length > 1) || (A.mie && A.mie.inviti.length) ? `<div class="riga-bottoni" style="margin:8px 0">
          ${A.mie.aziende.length > 1 ? `<button class="btn sec" data-az="cambia-azienda">${L('Cambia azienda')}</button>` : ''}
          ${A.mie.inviti.length ? `<button class="btn sec" data-az="vedi-inviti">${L('Inviti da decidere: {n}', { n: A.mie.inviti.length })}</button>` : ''}</div>` : ''}
        ${A.io.email ? `<div class="riga"><span>${L('E-mail')}</span><span class="dx">${esc(A.io.email)}</span></div>` : ''}
        ${titolare() ? '' : `<div class="riga"><label for="lingua-profilo">${L('Lingua')}</label><span class="dx">${sceltaLingua('lingua-profilo')}</span></div>`}
        <div class="riga"><span>${L('Avvisi su questo telefono')}</span><span class="dx" id="stato-avvisi">…</span></div>
        <div class="riga-bottoni" style="margin-top:10px"><button class="btn sec" data-az="notifiche" id="b-notifiche">${L('Attiva gli avvisi')}</button>
        ${A.io.email ? `<button class="btn sec" data-az="cambia-password">${L('Cambia la password')}</button>` : ''}</div>
        <div class="riga" style="margin-top:12px;border:0"><span>${L('Aspetto')}</span></div>
        <div class="tema-scelta" role="group" aria-label="${L('Aspetto')}">${[['scuro', 'Scuro'], ['chiaro', 'Chiaro'], ['auto', 'Come il telefono']].map(([k, t]) =>
          `<button data-az="tema" data-tema="${k}" aria-pressed="${temaScelto() === k}">${L(t)}</button>`).join('')}</div></div>
      <p class="sotto">${L('I tuoi dati: li tratta la tua azienda, e Pro Farmer per suo conto. Solo presenze, niente posizione in continuo né dati biometrici.')}
        <a href="https://www.iubenda.com/privacy-policy/12376136" target="_blank" rel="noopener">${L('Informativa privacy')}</a>.</p>
      <button class="btn chiaro" data-az="esci">${L('Esci')}</button>`;
  }
  // il dipendente cambia la sua lingua (3/11/2026): resta sul telefono e nella sua scheda
  function cambiaLingua(l) {
    impostaLingua(l, true);
    if (A && A.io) { A.io.lingua = l; rpc('pf_salva_lingua', { p_lingua: l }).catch(() => {}); }
    disegna(); toast(L('Lingua cambiata.'));
  }

  /* ---------------------------------------------------------- notifiche */
  function chiaveVapid() {
    const b = atob((VAPID + '='.repeat((4 - VAPID.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(b, c => c.charCodeAt(0));
  }
  function attivaNotifiche() {
    if (DEMO) return toast('Nella demo le notifiche non partono.');
    const suIPhone = /iphone|ipad|ipod/i.test(navigator.userAgent);
    const installata = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
    if (suIPhone && !installata) return toast(L('Su iPhone gli avvisi arrivano solo con l’app sulla schermata Home: in Safari tocca Condividi → Aggiungi alla schermata Home, poi apri Easy da lì.'));
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return toast(L('questo telefono non li riceve'));
    Notification.requestPermission().then(perm => {
      if (perm !== 'granted') { riempiAvvisi(); return toast(L('Avvisi non permessi: si cambiano nelle impostazioni del telefono.')); }
      return navigator.serviceWorker.ready
        .then(reg => reg.pushManager.getSubscription().then(s => s || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: chiaveVapid() })))
        .then(s => rpc('pf_salva_iscrizione', { s: { ...s.toJSON(), dispositivo: navigator.userAgent.slice(0, 200) } }))
        .then(() => { statoNotifiche.salvata = true; toast(L('Avvisi attivi su questo telefono.')); riempiAvvisi(); const box = document.getElementById('avvisi-box'); if (box) box.innerHTML = ''; });
    }).catch(() => toast(L('Non riesco ad attivare le notifiche: riprova.')));
  }
  /* Lo stato degli avvisi su questo telefono (dal 3/11/2026): 'attive',
     'spente', 'negate', 'installa' (iPhone senza l'app sulla schermata Home)
     o 'no' (il telefono non le riceve). Se sono attive, l'iscrizione si
     risalva a ogni apertura: così resta legata alla persona giusta. */
  function statoNotifiche() {
    if (DEMO) return Promise.resolve('spente');
    const suIPhone = /iphone|ipad|ipod/i.test(navigator.userAgent);
    const installata = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
    if (suIPhone && !installata) return Promise.resolve('installa');
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return Promise.resolve('no');
    if (Notification.permission === 'denied') return Promise.resolve('negate');
    if (Notification.permission !== 'granted') return Promise.resolve('spente');
    return navigator.serviceWorker.getRegistration().then(reg => reg && reg.pushManager.getSubscription())
      .then(sub => {
        if (!sub) return 'spente';
        if (!statoNotifiche.salvata) {
          statoNotifiche.salvata = true;
          rpc('pf_salva_iscrizione', { s: { ...sub.toJSON(), dispositivo: navigator.userAgent.slice(0, 200) } }).catch(() => {});
        }
        return 'attive';
      }).catch(() => 'spente');
  }
  const K_AVVISI_DOPO = 'pf-avvisi-dopo';
  function riempiAvvisi() {
    const box = document.getElementById('avvisi-box'), riga = document.getElementById('stato-avvisi');
    if (!box && !riga) return;
    statoNotifiche().then(st => {
      const b = document.getElementById('b-notifiche');
      if (riga) riga.innerHTML = { attive: `<b style="color:var(--verde)">${L('attivi')}</b>`, spente: L('spenti'), negate: `<b style="color:var(--rosso)">${L('bloccati')}</b>`,
        installa: L('prima installa l’app'), no: L('questo telefono non li riceve') }[st];
      if (b) { b.hidden = st === 'attive' || st === 'no'; b.textContent = st === 'negate' ? L('Come sbloccarli') : L('Attiva gli avvisi'); }
      if (!box || st === 'attive' || st === 'no' || DEMO && !location.search.includes('avvisi')) return;
      if (Date.now() < Number(leggi(K_AVVISI_DOPO, 0))) return;
      const perche = titolare() ? 'Così sai subito chi esce oltre l’orario e chi chiede ferie o riposi.'
        : L('Così sai subito quando escono i turni nuovi e quando il titolare risponde alle tue richieste.');
      const come = {
        installa: esc(L('Su iPhone gli avvisi arrivano solo con l’app sulla schermata Home: in Safari tocca Condividi → Aggiungi alla schermata Home, poi apri Easy da lì.')),
        negate: esc(L('Gli avvisi sono bloccati: si sbloccano nelle impostazioni del telefono (Notifiche → il browser o Easy).')),
        spente: perche }[st];
      box.innerHTML = `<div class="scheda avvisi-box"><b>${L('Attiva gli avvisi')}</b><p class="sotto" style="margin:4px 0 10px">${come}</p>
        <div class="riga-bottoni">${st === 'spente' ? `<button class="btn piccolo" data-az="notifiche">${L('Attiva gli avvisi')}</button>` : ''}
        <button class="btn sec piccolo" data-az="avvisi-dopo">${L('Più tardi')}</button></div></div>`;
    });
  }
  function togliNotifiche() {
    if (DEMO || !('serviceWorker' in navigator)) return Promise.resolve();
    // si toglie solo l'iscrizione di chi esce: sullo stesso telefono può esserci un altro account
    // che continua a ricevere i suoi avvisi (103, 20/12/2026). Al massimo 5 secondi, poi si esce lo stesso.
    return Promise.race([navigator.serviceWorker.getRegistration().then(reg => reg && reg.pushManager.getSubscription())
      .then(s => s && rpc('pf_togli_iscrizione', { endpoint: s.endpoint }).catch(() => {}))
      .catch(() => {}), new Promise(ok => setTimeout(ok, 5000))]);
  }

  /* ---------------------------------------------------- fogli (modali) */
  function foglio(titolo, html, dopo) {
    document.querySelectorAll('.velo').forEach(x => x.remove());
    daDoveFoglio = document.activeElement;
    const v = document.createElement('div');
    v.className = 'velo';
    v.innerHTML = `<div class="foglio" role="dialog" aria-modal="true" aria-label="${esc(titolo)}">
      <button class="chiudi" aria-label="Chiudi">✕</button><h2>${esc(titolo)}</h2>${html}</div>`;
    document.body.appendChild(v);
    const f = v.querySelector('.foglio');
    v.addEventListener('click', ev => { if (ev.target === v) chiudiFoglio(); });
    f.querySelector('.chiudi').addEventListener('click', chiudiFoglio);
    if (dopo) dopo(f);
    /* Il focus entra nel foglio anche sul telefono (VoiceOver, TalkBack) e Tab gira dentro
       il foglio, senza finire sulla pagina dietro (22/12/2026). Con il mouse va sul primo campo. */
    const primo = f.querySelector('input,select,textarea');
    if (primo && matchMedia('(pointer:fine)').matches) primo.focus();
    else { f.setAttribute('tabindex', '-1'); f.focus({ preventScroll: true }); }
    f.addEventListener('keydown', ev => {
      if (ev.key !== 'Tab') return;
      const t = [...f.querySelectorAll('button,a[href],input,select,textarea,[tabindex]:not([tabindex="-1"])')].filter(x => !x.disabled && x.offsetParent !== null);
      if (!t.length) return;
      if (ev.shiftKey && (document.activeElement === t[0] || document.activeElement === f)) { ev.preventDefault(); t[t.length - 1].focus(); }
      else if (!ev.shiftKey && document.activeElement === t[t.length - 1]) { ev.preventDefault(); t[0].focus(); }
    });
    return f;
  }
  // 20/12/2026: il foglio scende invece di sparire, Esc lo chiude, il focus torna dove era
  let daDoveFoglio = null;
  function chiudiFoglio() {
    const veli = document.querySelectorAll('.velo:not(.esce)');
    if (!veli.length) return;
    const lento = !matchMedia('(prefers-reduced-motion: reduce)').matches;
    veli.forEach(v => { if (!lento) { v.remove(); return; } v.classList.add('esce'); setTimeout(() => v.remove(), 170); });
    const d = daDoveFoglio; daDoveFoglio = null;
    if (d && d.isConnected && d.focus) d.focus({ preventScroll: true });
  }
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && document.querySelector('.velo:not(.esce)')) chiudiFoglio(); });
  function salvaE(funz, args, msg, f) {
    // tutti i pulsanti del foglio fermi finché il server risponde, anche «annullala» (22/12/2026)
    const bb = f ? [...f.querySelectorAll('button.btn')].filter(x => !x.disabled) : [];
    const err = f && f.querySelector('.errore');
    if (f && f.dataset.occupato) return Promise.resolve();
    if (f) f.dataset.occupato = '1';
    bb.forEach(x => { x.disabled = true; });
    return rpc(funz, args).then(r => {
      if (r && r.ok === false) throw Object.assign(new Error(r.motivo || 'Non salvato.'), { delDatabase: true });
      chiudiFoglio(); aggiorna(typeof msg === 'function' ? msg(r) : msg); return r;
    }).catch(e => { if (f) delete f.dataset.occupato; bb.forEach(x => { x.disabled = false; }); if (err) err.textContent = motivo(e); else toast(motivo(e)); });
  }

  /* ----------------------------------------------- timbrare per un altro */
  function timbraPer(pid) {
    const p = persona(pid);
    const verso = Conti.dentro(A.timbrature, pid, persona(pid)) ? 'uscita' : 'entrata';
    // un tocco per sbaglio scorrendo la lista non segna più niente (20/12/2026)
    if (!confirm(`Segno l’${verso} di ${nome(p)} adesso, alle ${Conti.roma(new Date().toISOString()).ora}?`)) return;
    rpc('pf_timbra_per', { p_persona: pid, p_verso: verso, p_quando: null, p_motivo: null })
      .then(() => aggiorna(`${p.nome}: ${verso} alle ${Conti.roma(new Date().toISOString()).ora}.`))
      .catch(e => toast(motivo(e)));
  }
  function foglioTimbraPerOra(pid, giorno) {
    const adesso = Conti.roma(new Date().toISOString());
    foglio('Timbra a un’altra ora', `
      <div class="campo"><label for="x-persona">Chi</label><select id="x-persona">${A.persone.filter(p => p.attivo !== false).map(p =>
        `<option value="${p.id}"${p.id === pid ? ' selected' : ''}>${esc(nome(p))}</option>`).join('')}</select></div>
      <div class="campo"><label for="x-verso">Entrata o uscita</label><select id="x-verso"><option value="entrata">Entrata</option><option value="uscita">Uscita</option></select></div>
      <div class="due"><div class="campo"><label for="x-giorno">Giorno</label><input id="x-giorno" type="date" value="${giorno || adesso.giorno}" max="${adesso.giorno}"></div>
        <div class="campo"><label for="x-ora">Ora</label><input id="x-ora" type="time" value="${adesso.ora}"></div></div>
      <div class="campo"><label for="x-motivo">Motivo</label><input id="x-motivo" placeholder="Per esempio: aveva il telefono scarico" maxlength="200"></div>
      <p class="errore" id="x-err"></p><button class="btn pieno" id="x-salva">Salva</button>`, f => {
      f.querySelector('#x-salva').addEventListener('click', () => {
        const quando = istante(f.querySelector('#x-giorno').value, f.querySelector('#x-ora').value);
        if (!quando) return (f.querySelector('#x-err').textContent = 'Giorno e ora, per favore.');
        // come nella correzione: un'uscita senza entrata prima, o due entrate di fila, si confermano (20/12/2026)
        const chi = f.querySelector('#x-persona').value, v = f.querySelector('#x-verso').value, per = persona(chi);
        const prima = Conti.valide(A.timbrature).filter(x => x.persona === chi && x.quando < quando
          && new Date(quando) - new Date(x.quando) < Conti.apertaMs(per)).sort((a, b) => a.quando.localeCompare(b.quando)).pop();
        if (v === 'uscita' && (!prima || prima.verso !== 'entrata')
          && !confirm(`Prima delle ${f.querySelector('#x-ora').value} ${per ? nome(per) : ''} non ha un’entrata aperta: questa uscita resterebbe da sola. Va bene lo stesso?`)) return;
        if (v === 'entrata' && prima && prima.verso === 'entrata'
          && !confirm(`${per ? nome(per) : 'Questa persona'} ha già un’entrata alle ${ora(prima.quando)} senza uscita. Segno un’altra entrata lo stesso?`)) return;
        salvaE('pf_timbra_per', { p_persona: f.querySelector('#x-persona').value, p_verso: f.querySelector('#x-verso').value,
          p_quando: quando, p_motivo: f.querySelector('#x-motivo').value }, 'Salvata.', f);
      });
    });
  }
  // giorno e ora italiani → istante ISO
  function istante(g, hm) {
    if (!g || !hm) return null;
    return Conti.istante(g, hm).toISOString();   // giusto anche nelle notti del cambio d'ora (20/12/2026)
  }
  function foglioCorreggi(t) {
    const p = persona(t.persona); const r = Conti.roma(t.quando);
    foglio(`Correggi · ${p ? p.nome : ''}`, `<p class="sotto">${t.verso === 'entrata' ? 'Entrata' : 'Uscita'} del ${dataIt(r.giorno)} alle ${r.ora}
      (${t.pro_farmer ? 'scritta da Pro Farmer' : (MODI[t.modo] || '')}). La riga di adesso resta nello storico.</p>
      <div class="campo"><label for="c-verso">Entrata o uscita</label><select id="c-verso"><option value="entrata"${t.verso === 'entrata' ? ' selected' : ''}>Entrata</option>
        <option value="uscita"${t.verso === 'uscita' ? ' selected' : ''}>Uscita</option></select></div>
      <div class="due"><div class="campo"><label for="c-giorno">Giorno</label><input id="c-giorno" type="date" value="${r.giorno}"></div>
        <div class="campo"><label for="c-ora">Ora giusta</label><input id="c-ora" type="time" value="${r.ora}"></div></div>
      ${t.ora_telefono ? `<p class="sotto">Fatta senza rete: il telefono diceva ${dataIt(Conti.roma(t.ora_telefono).giorno)} alle ${ora(t.ora_telefono)}.</p>
        <button class="btn sec" id="c-telefono" type="button">Usa l’ora del telefono</button>` : ''}
      <div class="campo"><label for="c-motivo">Motivo (obbligatorio)</label><input id="c-motivo" maxlength="200"></div>
      <p class="errore" id="c-err"></p>
      <button class="btn pieno" id="c-salva">Correggi</button><button class="btn chiaro" id="c-annulla">Era sbagliata: annullala</button>
      ${t.verso === 'entrata' ? '<button class="btn sec" id="c-uscita">Aggiungi l’uscita mancante</button>' : ''}
      ${t.modo === 'telefono' ? `<details class="posizione-straordinaria"><summary class="sotto">Vedi la posizione (solo in casi straordinari)</summary>
        <p class="sotto">La posizione resta 30 giorni. Scrivi perché la guardi: la consultazione resta registrata.</p>
        <div class="campo"><label for="c-pmotivo">Motivo</label><input id="c-pmotivo" maxlength="300" placeholder="Per esempio: dubbio sulla timbratura del 7/11"></div>
        <button class="btn sec" id="c-pos" type="button">Vedi la posizione</button><p class="sotto" id="c-pos-esito"></p></details>` : ''}`, f => {
      const m = () => f.querySelector('#c-motivo').value;
      const tel = f.querySelector('#c-telefono');
      if (tel) tel.addEventListener('click', () => {
        const rt = Conti.roma(t.ora_telefono);
        f.querySelector('#c-giorno').value = rt.giorno; f.querySelector('#c-ora').value = rt.ora;
        if (!m()) f.querySelector('#c-motivo').value = 'Fatta senza rete: ora del telefono';
      });
      f.querySelector('#c-salva').addEventListener('click', () => {
        const q = istante(f.querySelector('#c-giorno').value, f.querySelector('#c-ora').value), v = f.querySelector('#c-verso').value;
        // un'ora che scavalca la timbratura prima o dopo (per esempio un'uscita prima dell'entrata) si conferma (20/12/2026)
        if (q) {
          const altre = Conti.valide(A.timbrature).filter(x => x.persona === t.persona && x.id !== t.id).sort((a, b) => a.quando.localeCompare(b.quando));
          const prima = altre.filter(x => x.quando < t.quando).pop(), dopo = altre.find(x => x.quando > t.quando);
          const scavalca = (prima && new Date(q) <= new Date(prima.quando)) || (dopo && new Date(q) >= new Date(dopo.quando));
          const versoStrano = v === 'uscita' && prima && prima.verso !== 'entrata' && !scavalca;
          if ((scavalca || versoStrano) && !confirm(scavalca
            ? `Con le ${f.querySelector('#c-ora').value} questa ${v} viene ${prima && new Date(q) <= new Date(prima.quando) ? 'prima' : 'dopo'} di un’altra timbratura (${v === 'uscita' ? 'per esempio prima dell’entrata' : 'l’ordine cambia'}). Va bene lo stesso?`
            : 'Prima di questa uscita non c’è un’entrata. Va bene lo stesso?')) return;
        }
        salvaE('pf_correggi', { p_id: t.id, p_quando: q, p_verso: v, p_annulla: false, p_motivo: m() }, 'Corretta.', f);
      });
      f.querySelector('#c-annulla').addEventListener('click', () => salvaE('pf_correggi', { p_id: t.id, p_quando: null, p_verso: null, p_annulla: true, p_motivo: m() }, 'Annullata.', f));
      const u = f.querySelector('#c-uscita');
      // l'uscita mancante si propone il giorno dell'entrata, non oggi (20/12/2026)
      if (u) u.addEventListener('click', () => { chiudiFoglio(); foglioTimbraPerOra(t.persona, r.giorno); const s = document.getElementById('x-verso'); if (s) s.value = 'uscita'; });
      const vedi = f.querySelector('#c-pos');
      if (vedi) vedi.addEventListener('click', () => {
        const out = f.querySelector('#c-pos-esito'), perche = f.querySelector('#c-pmotivo').value.trim();
        if (perche.length < 5) { out.textContent = 'Scrivi il motivo: la consultazione resta registrata.'; return; }
        vedi.disabled = true;
        (DEMO ? Promise.resolve({ trovata: true, lat: 45.2, lon: 10.0, precisione: 15 }) : rpc('pf_posizione_timbratura', { p_id: t.id, p_motivo: perche }))
          .then(r => {
            out.innerHTML = !r.trovata ? 'Per questa timbratura la posizione non c’è: è più vecchia di 30 giorni, o il telefono non l’ha data.'
              : `Precisione del telefono ${r.precisione} m. <a href="https://www.openstreetmap.org/?mlat=${r.lat}&mlon=${r.lon}#map=18/${r.lat}/${r.lon}" target="_blank" rel="noopener">Apri sulla cartina</a>`;
          }).catch(e => { out.textContent = motivo(e); vedi.disabled = false; });
      });
    });
  }

  /* --------------------------------------------------------- i tocchi */
  const AZ = {
    esci, notifiche: attivaNotifiche,
    'avvisi-dopo': () => { scrivi(K_AVVISI_DOPO, Date.now() + 3 * 864e5); const box = document.getElementById('avvisi-box'); if (box) box.innerHTML = ''; },
    'cambia-password': () => {
      if (DEMO) return toast('Nella app vera scegli qui una password nuova.');
      emailAccesso = A.io.email || emailAccesso;
      mostraPassword(() => disegna(), true);
    },
    'doc-nomina': () => documento(Documenti.nomina(A.azienda), 'La nomina'),
    'doc-informativa': () => documento(Documenti.informativa(A.azienda), 'Informativa per i dipendenti'),
    'doc-condizioni': ev => { if (ev && ev.preventDefault) ev.preventDefault(); documento(Documenti.condizioni(), 'Condizioni d’uso di Easy'); },
    ricarica: () => carica(),
    'accetta-invito': b => {
      b.disabled = true;
      rpc('pf_accetta_invito', { p_persona: b.dataset.id }).then(() => { try { sessionStorage.removeItem(K_INVITI_DOPO); } catch (e) {} location.hash = ''; return carica(); })
        .catch(e => { b.disabled = false; toast(motivo(e)); });
    },
    'rifiuta-invito': b => {
      if (!confirm(L('Non entri in {azienda}: avvisiamo il titolare che l’invito non è per te. Va bene?', { azienda: b.dataset.ragione }))) return;
      b.disabled = true;
      rpc('pf_rifiuta_invito', { p_persona: b.dataset.id }).then(() => (A ? carica() : richiesta()))
        .catch(e => { b.disabled = false; toast(motivo(e)); });
    },
    'inviti-dopo': () => { try { sessionStorage.setItem(K_INVITI_DOPO, '1'); } catch (e) {} disegna(); },
    'vedi-inviti': () => schermoInviti(A.mie.inviti, true),
    'cambia-azienda': () => {
      // le timbrature salvate senza rete partono prima, nell'azienda dove sono state fatte
      if (codaMia()) return toast(L('Prima devono partire le timbrature salvate sul telefono: aspetta che torni la rete.'));
      schermoScegli();
    },
    'scegli-azienda': b => {
      b.disabled = true;
      rpc('pf_scegli_azienda', { p_azienda: b.dataset.id }).then(() => { location.hash = ''; return carica(); })
        .catch(e => { b.disabled = false; toast(motivo(e)); });
    },
    'entra-azienda': b => {   // Pro Farmer entra in un'azienda come il titolare (100)
      if (codaMia()) return toast(L('Prima devono partire le timbrature salvate sul telefono: aspetta che torni la rete.'));
      b.disabled = true;
      rpc('pf_entra_azienda', { p_azienda: b.dataset.id }).then(() => { location.hash = ''; return carica(); })
        .catch(e => { b.disabled = false; toast(motivo(e)); });
    },
    'amm-elenco': () => schermoAmministratore(),
    'stampa-doc': () => stampaDoc(documento.ultimo || ''),
    'accetta-nomina': b => {
      const ok = document.getElementById('nomina-ok');
      if (!ok || !ok.checked) { document.getElementById('nomina-err').textContent = 'Spunta la casella per accettare.'; return; }
      b.disabled = true; b.textContent = 'Un attimo…';
      rpc('pf_accetta_nomina', { p_versione: Documenti.VERSIONE })
        .then(() => aggiorna('Fatto. Adesso aggiungi le persone e manda loro l’accesso.'))
        .catch(e => { b.disabled = false; b.textContent = 'Accetto e comincio'; document.getElementById('nomina-err').textContent = motivo(e); });
    },
    'timbra-per': b => timbraPer(b.dataset.id),
    'rifiutata-vista': b => { scrivi(K_RIFIUTATE, leggi(K_RIFIUTATE, []).filter(c => c.args.p_chiave !== b.dataset.chiave)); disegna(); },
    'timbra-per-ora': () => foglioTimbraPerOra(),
    correggi: b => foglioCorreggi(A.timbrature.find(t => t.id === b.dataset.id)),
    sett: b => { settimana = Conti.piuGiorni(settimana, Number(b.dataset.n)); giornoVisto = Conti.piuGiorni(giornoVisto, Number(b.dataset.n)); disegna(); },
    'giorno-visto': b => { giornoVisto = b.dataset.giorno; disegna(); },
    tipi: () => foglioTipi(),
    cella: b => foglioCella(b.dataset.tipo, b.dataset.giorno),
    lavori: b => foglioLavori(b.dataset.giorno),
    'copia-sett': () => { if (confirm('Copio turni, feste e lavori della settimana prima in questa?')) rpc('pf_copia_settimana', { p_lunedi: settimana }).then(() => aggiorna('Copiata: cambia quello che serve e pubblica.')).catch(e => toast(motivo(e))); },
    paga: b => foglioPaga(b.dataset.id),
    mese: b => {
      const [a, m] = mese.split('-').map(Number); const d = new Date(Date.UTC(a, m - 1 + Number(b.dataset.n), 1));
      const nuovo = d.toISOString().slice(0, 7); if (nuovo > Conti.oggi().slice(0, 7)) return;
      mese = nuovo; disegna();
    },
    'turno-nuovo': b => foglioTurno(null, b.dataset.giorno),
    turno: b => foglioTurno(A.turni.find(u => u.id === b.dataset.id), b.dataset.giorno),
    compito: b => { const m = A.mansioni.find(x => x.id === b.dataset.id); if (m) foglio(m.titolo, `<p style="white-space:pre-line">${esc(m.istruzioni)}</p>`); },
    pubblica: () => rpc('pf_pubblica_settimana', { p_lunedi: settimana })
      .then(r => aggiorna(r.avvisati ? `Turni pubblicati: avvisate ${r.avvisati} persone.` : 'Turni pubblicati. Chi ha le notifiche attive riceve l’avviso.'))
      .catch(e => toast(motivo(e))),
    'assenza-nuova': () => foglioAssenza(),
    decidi: b => rpc('pf_decidi_assenza', { p_id: b.dataset.id, p_esito: b.dataset.esito })
      .then(() => aggiorna({ approvata: 'Approvata: gli arriva la notifica.', rifiutata: 'Non approvata: gli arriva la notifica.', annullata: 'Tolta.' }[b.dataset.esito]))
      .catch(e => toast(motivo(e))),
    ritira: b => rpc('pf_ritira_assenza', { p_id: b.dataset.id }).then(() => aggiorna(L('Richiesta ritirata.'))).catch(e => toast(motivo(e))),
    dettaglio: b => { const el = document.getElementById('mese-dati'); if (el && el._fogli) dettaglio(el._fogli[Number(b.dataset.i)]); },
    excel: () => { const el = document.getElementById('mese-dati'); if (el && el._fogli) excel(el._fogli); },
    stampa: () => { const el = document.getElementById('mese-dati'); if (el && el._fogli) stampa(el._fogli); },
    persona: b => foglioPersona(b.dataset.id ? persona(b.dataset.id) : null),
    regole: () => foglioRegole(),
    mansione: b => foglioMansione(b.dataset.id ? A.mansioni.find(m => m.id === b.dataset.id) : null),
    tema: b => { applicaTema(b.dataset.tema); document.querySelectorAll('[data-az="tema"]').forEach(x => x.setAttribute('aria-pressed', String(x === b))); },
    'timbra-io': b => timbraIo(b.dataset.verso),
    abilita: b => abilita(b),
    rifiuta: b => rifiuta(b),
    'attiva-azienda': () => (amm ? Promise.resolve() : caricaAziende()).then(foglioAttiva).catch(e => toast(motivo(e))),
    'invita-titolare': b => { b.disabled = true; b.textContent = 'Mando…'; invitaTitolare(b.dataset.id).then(ok => ok ? ricaricaAziende('Accesso mandato al titolare.') : (b.disabled = false, b.textContent = 'Riprova', toast('E-mail non partita: riprova.'))); }
  };
  document.addEventListener('click', ev => {
    const b = ev.target.closest('[data-az]');
    if (!b || !AZ[b.dataset.az]) return;
    if (b.tagName === 'A') ev.preventDefault();
    // niente doppio tocco (22/12/2026): se l'azione manda qualcosa al server, il pulsante resta
    // fermo finché non risponde (Pubblica e avvisa, Approva/Rifiuta, Ritira, …)
    if (b.dataset.occupato) return;
    const r = AZ[b.dataset.az](b.tagName === 'A' ? ev : b, ev);
    if (r && typeof r.then === 'function' && b.tagName === 'BUTTON') {
      b.dataset.occupato = '1'; b.disabled = true;
      const libera = () => { delete b.dataset.occupato; if (b.isConnected) b.disabled = false; };
      r.then(libera, libera);
    }
  });
  document.addEventListener('keydown', ev => {
    if (ev.key === 'Enter' && ev.target.matches('tr[data-az]')) ev.target.click();
  });
  document.addEventListener('change', ev => {
    if (ev.target.id === 'lingua-profilo') return cambiaLingua(ev.target.value);
    if (ev.target.id === 'lingua-accesso') {
      impostaLingua(ev.target.value, true); linguaScelta = true;
      if (A && A.io && A.io.ruolo !== 'titolare') { A.io.lingua = LINGUA; rpc('pf_salva_lingua', { p_lingua: LINGUA }).catch(() => {}); }
      const el = document.getElementById('email') || document.getElementById('p-email'); if (el && el.value.trim()) emailAccesso = el.value.trim();
      return ridisegnaAccesso();
    }
    if (ev.target.id !== 'demo-chi') return;
    const v = ev.target.value;
    PFDemo.diventa(v); location.hash = ''; carica();
  });
  document.addEventListener('click', ev => {
    if (ev.target.id === 'demo-ricomincia') { PFDemo.ricomincia(); location.hash = ''; location.reload(); }   // controllo 19/11/2026
  });

  // i link «#collega=» del telefono senza e-mail non valgono più (30/10/2026)
  function collegamentoVecchio() {
    history.replaceState(null, '', location.pathname + location.search);
    mostraAccesso('', 'Il collegamento del telefono senza e-mail non si usa più: chiedi al titolare di mandarti l’accesso alla tua e-mail, poi entra qui.');
  }

  /* Dal 20/12/2026: l'app rimasta in sottofondo, tornando in primo piano, ricarica i
     dati (chi è dentro, turni, oggi) se sono passati più di 60 secondi e non c'è un
     foglio aperto; e chiede al service worker se c'è una versione nuova. Sulle
     schermate Home e Oggi i dati si rinfrescano anche ogni 5 minuti. */
  function rinfresca(forza) {
    if (!A || document.hidden || navigator.onLine === false || document.querySelector('.velo')) return;
    if (!forza && Date.now() - caricataIl < 60000) return;
    if (!document.getElementById('corpo')) return;      // accesso, inviti, nomina: non si tocca
    const y = window.scrollY;
    carica(() => { disegna(); window.scrollTo(0, y); });
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    rinfresca();
    if (!DEMO && 'serviceWorker' in navigator) navigator.serviceWorker.getRegistration().then(r => r && r.update()).catch(() => {});
  });
  setInterval(() => { if (A && ['home', 'oggi'].includes(vistaDaHash())) rinfresca(true); }, 5 * 60000);

  /* ------------------------------------------------------------ partenza */
  window.addEventListener('hashchange', () => {
    const h = location.hash;
    if (/#collega=/.test(h)) return collegamentoVecchio();
    if (h === '#primo-accesso' && !A) return mostraAccesso();
    if (A) disegna();
  });

  function parti() {
    if ('serviceWorker' in navigator && !DEMO && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
    if (/#collega=/.test(location.hash)) return collegamentoVecchio();
    // il tablet di stalla (31/10/2026) e i QR (2/11/2026) non ci sono più: via la chiave e gli indirizzi vecchi
    if (!DEMO) scrivi('pf-chiosco', null);
    if (location.hash === '#chiosco' || /^#t=/.test(location.hash)) history.replaceState(null, '', location.pathname + location.search);
    if (DEMO) return carica(() => disegna());
    // in stalla il telefono può dirsi «connesso» senza dati: il rinnovo dell'accesso non risponde.
    // Dopo 6 secondi, o se il rinnovo non è riuscito ma l'accesso è ancora sul telefono, si apre
    // dalla copia e le timbrature vanno in coda (20/12/2026)
    const accessoSalvato = () => { try { return !!localStorage.getItem('pf-accesso'); } catch (e) { return false; } };
    Promise.race([collegamento().auth.getSession(), new Promise(ok => setTimeout(() => ok({ data: {}, lento: true }), copia() ? 6000 : 45000))])
      .catch(() => ({ data: {}, lento: true })).then(({ data, error, lento }) => {
      data = data || {};
      try { localStorage.removeItem('pf-telefono'); } catch (e) {}   // il vecchio collegamento senza e-mail (fino al 30/10/2026)
      if (!data.session && copia() && (navigator.onLine === false || ((lento || error) && accessoSalvato()))) {
        // senza segnale il gettone non si rinnova: si apre dalla copia, le timbrature vanno in coda
        A = copia(); uniscoCoda(); impostaLingua(A.io.ruolo === 'titolare' ? 'it' : (A.io.lingua || 'it'));
        toast(L('Senza rete: vedi i dati di prima.')); return disegna();
      }
      if (!data.session) {
        const h = new URLSearchParams(location.hash.replace(/^#/, ''));
        if (h.get('access_token') && h.get('refresh_token')) {
          // un link di conferma di un'e-mail vecchia: entra con i suoi gettoni
          history.replaceState(null, '', location.pathname);
          return collegamento().auth.setSession({ access_token: h.get('access_token'), refresh_token: h.get('refresh_token') })
            .then(({ error }) => error ? mostraAccesso(L('Il link dell’e-mail non vale più: scrivi la tua e-mail e tocca «Avanti».')) : carica())
            .catch(() => mostraAccesso(noRete()));
        }
        if (h.get('error') || h.get('error_code')) {
          history.replaceState(null, '', location.pathname);
          return mostraAccesso(L('Il link dell’e-mail non vale più: scrivi la tua e-mail e tocca «Avanti».'));
        }
        // il link dell'e-mail d'invito (#primo-accesso) porta alla stessa porta unica (21/11/2026)
        if (location.hash === '#primo-accesso') { history.replaceState(null, '', location.pathname + location.search); return mostraAccesso(''); }
        return attesa() && !attesa().sospesa ? mostraCodice() : mostraAccesso('');
      }
      if (location.hash === '#primo-accesso') history.replaceState(null, '', location.pathname + location.search);
      carica(() => disegna());
    });
  }
  return { parti };
})();

PF.parti();
