/* ============================================================================
   App Pro Farmer · i documenti di Presenze e turni (dal 30/10/2026)
   ----------------------------------------------------------------------------
   Due testi, scritti qui una volta sola:
     - la nomina di Pro Farmer a responsabile del trattamento (art. 28 GDPR),
       che il titolare accetta nell'app prima di cominciare: il database
       registra versione, data e chi l'ha accettata (37-nomina-responsabile.sql);
     - il modello di informativa ai dipendenti (artt. 13 GDPR, 4 Statuto dei
       lavoratori), che il titolare stampa già compilato con la sua azienda.
   Testi con l'ok del legale (v8, 23/12/2026). Se il testo della nomina cambia, cambia
   anche VERSIONE (qui e in 37-nomina-responsabile.sql): i titolari la
   riaccettano. «App Pro Farmer/strumenti/documenti-per-legale.mjs» ne fa una
   copia da mandare al legale.
   ========================================================================== */

const Documenti = (() => {
  const VERSIONE = 'nomina-2026-12-v8';   // v8 (23/12, Giulio, ok del legale): niente più abbonamento, accesso con password e verifica in due passaggi, Pro Farmer vede la paga e non cambia la scheda del Titolare, dati in più (nazionalità e lingua, telefono per gli avvisi, ora del telefono senza rete), OpenStreetMap; v7 (20/12, Giulio): Pro Farmer può consultare e correggere i dati dell'azienda (un solo account, modifiche firmate); v6 (7/11): la posizione della timbratura in un registro di 30 giorni, consultato solo in casi straordinari, al posto di dentro/fuori; v5 (31/10): niente più PIN né tablet, in più la paga oraria e i lavori del giorno; v4: Cloudflare Turnstile; v3: il dipendente timbra dal suo account
  const CONDIZIONI = 'condizioni-easy-2026-12-v2';
  const PF = 'Pro Farmer S.r.l.s., Via Milazzo 19, 26100 Cremona (CR), P.IVA 01797050190, info@profarmer.it';
  const e = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* I fornitori di cui si serve Pro Farmer per l'app (sub-responsabili). */
  const SUB = [
    ['Supabase Inc.', 'database, accesso e funzioni dell’app; i dati stanno nella regione europea (Francoforte, Germania)'],
    ['Resend Inc.', 'invio delle e-mail di accesso e di servizio'],
    ['Cloudflare Inc. (Turnstile)', 'controllo anti-robot quando si entra nell’app; vede i dati tecnici del browser, non i dati delle presenze'],
    ['GitHub Inc. (GitHub Pages)', 'pubblicazione delle pagine dell’app; non riceve i dati delle presenze'],
    ['Servizi di notifica dei telefoni (Apple, Google, Mozilla)', 'consegna delle notifiche a chi le ha attivate; ricevono solo il testo della notifica'],
    ['OpenStreetMap Foundation', 'mostra la cartina quando il Titolare apre la posizione di una timbratura; riceve solo le coordinate di quel punto']
  ];

  function nomina(az) {
    const a = e(az && az.ragione || '[azienda]');
    return `
<h2>Nomina di Pro Farmer a responsabile del trattamento</h2>
<p class="doc-nota">Accordo ai sensi dell’art. 28 del Regolamento (UE) 2016/679 (GDPR) · versione ${VERSIONE}</p>
<p><b>Tra</b> ${a} (il «<b>Titolare</b>»), che usa Easy, l’app di Pro Farmer, per la gestione delle presenze e dei turni dei propri dipendenti,
<b>e</b> ${e(PF)} (il «<b>Responsabile</b>»), che fornisce l’app.</p>

<h3>1. Oggetto e durata</h3>
<p>Il Titolare nomina il Responsabile per i trattamenti necessari a fornire Easy, l’app di Pro Farmer per le presenze e i turni (easy.profarmer.it),
per tutta la durata del servizio, gratuito per i clienti piùLact, e fino alla restituzione o cancellazione dei dati prevista al punto 9.</p>

<h3>2. Natura e finalità</h3>
<p>Registrazione delle entrate e uscite, delle ferie, dei riposi, dei permessi e della malattia; preparazione dei turni e dei compiti;
riepilogo mensile delle ore da consegnare al consulente del lavoro; invio di notifiche e promemoria di servizio.
Il Responsabile tratta i dati <b>solo su istruzione documentata del Titolare</b>, che sono questo accordo e le impostazioni che il Titolare sceglie nell’app,
e non li usa per finalità proprie, commerciali o di profilazione.</p>

<h3>3. Interessati e dati</h3>
<p>Interessati: i dipendenti e i collaboratori che il Titolare inserisce nell’app, e il Titolare stesso.
Dati: nome e cognome, indirizzo e-mail, nazionalità e lingua dell’app, orario di contratto, paga oraria netta (inserita dal Titolare per il proprio riepilogo del mese,
non visibile ai dipendenti; la vede anche il Responsabile quando entra nell’azienda per assistenza, come al punto 5),
orari di entrata e uscita (per le timbrature fatte senza rete anche l’ora segnata dal telefono, che il Titolare può confermare), i dati tecnici del telefono
per consegnare le notifiche a chi le attiva, assenze e relativo tipo, turni, lavori del giorno, compiti, correzioni con il loro motivo; se il Titolare sceglie di usare la posizione,
la posizione del telefono (coordinate e precisione) letta <b>solo nel momento della timbratura</b>. La posizione è conservata in un registro separato
per <b>30 giorni</b> dalla timbratura e poi cancellata automaticamente; il Titolare la consulta <b>solo in casi straordinari</b> (per esempio un dubbio
su una timbratura), indicando ogni volta il motivo, e ogni consultazione resta registrata.
<b>Non si trattano dati biometrici</b> e non si traccia la posizione in continuo. La malattia è indicata solo come tipo di assenza, senza diagnosi.</p>

<h3>4. Obblighi del Titolare</h3>
<p>Il Titolare: dà ai dipendenti l’informativa (l’app ne fornisce un modello); verifica, con il proprio consulente, che l’uso dell’app sia conforme
alla disciplina del lavoro, compreso l’art. 4 della legge 300/1970; inserisce solo dati necessari; custodisce il proprio accesso.</p>

<h3>5. Riservatezza e sicurezza</h3>
<p>Il Responsabile autorizza al trattamento solo persone vincolate alla riservatezza e adotta misure adeguate ai sensi dell’art. 32 GDPR, fra cui:
accesso con e-mail e password personale (un codice temporaneo per e-mail serve solo al primo accesso e per recuperare la password),
e per l’account di Pro Farmer anche la verifica in due passaggi; separazione dei dati per azienda e per ruolo a livello di database; dati in transito cifrati (HTTPS);
storico non modificabile delle timbrature; copie di sicurezza del fornitore del database. <b>Il Titolare autorizza il Responsabile a consultare
e correggere i dati dell’azienda in Easy</b> (presenze, assenze, persone, regole) per assistenza, controllo del corretto funzionamento e manutenzione del servizio,
tramite un solo account di Pro Farmer riservato a personale autorizzato; ogni modifica del Responsabile resta registrata a suo nome, è visibile al Titolare
e non sostituisce le decisioni del Titolare sul rapporto di lavoro. Il Responsabile non modifica la scheda del Titolare (e-mail, ruolo, accesso). Il registro delle posizioni resta consultabile con le stesse regole del Titolare (motivo scritto e traccia).</p>

<h3>6. Sub-responsabili</h3>
<p>Il Titolare autorizza in via generale il Responsabile a servirsi dei fornitori seguenti, vincolati a obblighi equivalenti:</p>
<ul>${SUB.map(([n, c]) => `<li><b>${e(n)}</b>: ${e(c)}.</li>`).join('')}</ul>
<p>Il Responsabile informa il Titolare di ogni aggiunta o sostituzione con almeno 30 giorni di anticipo, nell’app o per e-mail; il Titolare può opporsi
e, in tal caso, recedere dal servizio. Eventuali trasferimenti fuori dall’Unione europea avvengono con le garanzie degli artt. 44-49 GDPR
(per esempio le clausole contrattuali tipo della Commissione).</p>

<h3>7. Assistenza al Titolare</h3>
<p>Il Responsabile assiste il Titolare, con misure tecniche adeguate, nel rispondere alle richieste dei dipendenti (accesso, rettifica, cancellazione,
limitazione, portabilità, opposizione) e negli adempimenti degli artt. 32-36 GDPR. L’esportazione dei dati (Excel e PDF) è sempre disponibile nell’app.</p>

<h3>8. Violazioni dei dati</h3>
<p>Il Responsabile comunica al Titolare ogni violazione dei dati personali senza ingiustificato ritardo, e comunque entro 48 ore dalla scoperta,
con le informazioni disponibili per la notifica all’autorità ai sensi dell’art. 33 GDPR.</p>

<h3>9. Fine del servizio</h3>
<p>Alla fine del servizio il Titolare può esportare tutti i dati per 30 giorni; poi il Responsabile li cancella entro i successivi 60 giorni,
salvo che il Titolare chieda di conservarli più a lungo per gli obblighi di legge sulla conservazione dei documenti di lavoro.</p>

<h3>10. Verifiche</h3>
<p>Il Responsabile mette a disposizione del Titolare le informazioni necessarie a dimostrare il rispetto di questo accordo e consente verifiche,
con preavviso ragionevole e senza oneri irragionevoli.</p>

<p class="doc-nota">L’accettazione nell’app vale come firma: il database registra versione, data e ora, e chi ha accettato per il Titolare.</p>`;
  }

  function informativa(az, consulente) {
    const a = e(az && az.ragione || '[ragione sociale dell’azienda]');
    const dove = e([az && az.comune, az && az.provincia].filter(Boolean).join(' ') || '[sede]');
    return `
<h2>Informativa ai dipendenti sul trattamento dei dati di presenza</h2>
<p class="doc-nota">Ai sensi degli artt. 13 del Regolamento (UE) 2016/679 (GDPR) e 4 della legge 300/1970 · modello fornito da Pro Farmer</p>

<h3>Chi tratta i tuoi dati</h3>
<p>Il <b>titolare del trattamento</b> è ${a}, ${dove} (il tuo datore di lavoro). Per la gestione delle presenze usa Easy, l’app di Pro Farmer:
${e(PF)} tratta i dati <b>per conto dell’azienda</b>, come responsabile del trattamento, e non li usa per altri scopi.</p>

<h3>Perché</h3>
<ul>
<li>Registrare l’orario di entrata e di uscita e calcolare le ore di lavoro, gli straordinari e le assenze.</li>
<li>Gestire ferie, riposi, permessi e malattia, e organizzare i turni e i compiti.</li>
<li>Preparare il riepilogo mensile per il consulente del lavoro e adempiere agli obblighi di legge e di contratto (paghe, libro unico, controlli).</li>
</ul>
<p>Base giuridica: esecuzione del contratto di lavoro e obblighi di legge (art. 6, par. 1, lett. b e c GDPR; art. 88 GDPR).
L’app è uno strumento di registrazione degli accessi e delle presenze ai sensi dell’art. 4, comma 2, della legge 300/1970: <b>non serve a controllare a distanza l’attività lavorativa</b>.</p>

<h3>Quali dati</h3>
<p>Nome e cognome; e-mail, con cui entri nell’app (la password la scegli tu e nessuno la vede); nazionalità e lingua dell’app; orario di contratto; la paga oraria, che il titolare inserisce per il suo riepilogo del mese (nell’app tu non la vedi: la vedono il titolare e Pro Farmer quando dà assistenza);
orari di entrata e uscita (se timbri senza rete, anche l’ora segnata dal tuo telefono); assenze e loro tipo (senza diagnosi); turni, lavori del giorno e compiti; eventuali correzioni del titolare o di Pro Farmer con il motivo;
se attivi gli avvisi, i dati tecnici del telefono che servono a mandarteli.</p>
<ul>
<li><b>Niente dati biometrici</b> (impronte, volto).</li>
<li><b>Niente posizione in continuo.</b> ${az && (az.verifica || 'posizione') === 'posizione'
  ? 'Quando timbri dal telefono, solo in quel momento l’app registra la posizione del telefono (coordinate e precisione). Si tiene per 30 giorni in un registro separato e poi si cancella da sola. Il titolare la guarda solo in casi straordinari, per esempio un dubbio su una timbratura, scrivendo ogni volta il motivo: ogni consultazione resta registrata. Se non dai il permesso della posizione la timbratura vale lo stesso, segnata «senza posizione».'
  : 'La posizione del telefono non viene usata.'}</li>
<li>Timbri dal tuo telefono, entrando nell’app con la tua e-mail e la tua password.
La password è personale: non darla ai colleghi, non timbrare per loro e non farlo fare a loro per te.</li>
</ul>

<h3>Chi li vede</h3>
<p>Il titolare e chi in azienda gestisce il personale; il consulente del lavoro${consulente ? ` (${e(consulente)})` : ''}, per le paghe;
Pro Farmer, per conto dell’azienda, per assistenza e per far funzionare l’app (può anche correggere i dati: ogni sua modifica resta registrata a suo nome), e i suoi fornitori tecnici (database in Unione europea, invio e-mail e notifiche).
I colleghi vedono solo se sei presente o assente, non il motivo.</p>

<h3>Per quanto tempo</h3>
<p>Per la durata del rapporto di lavoro e poi per i tempi previsti dalla legge per i documenti di lavoro e di paga. La posizione delle timbrature si cancella dopo 30 giorni.</p>

<h3>I tuoi diritti</h3>
<p>Puoi chiedere all’azienda di vedere i tuoi dati, correggerli, e negli altri casi previsti cancellarli, limitarne l’uso, opporti o averne copia
(artt. 15-22 GDPR). Le tue ore le vedi anche nell’app. Se ritieni che i tuoi dati siano trattati in modo non corretto puoi rivolgerti al
Garante per la protezione dei dati personali (garanteprivacy.it).</p>

<h3>Per informazioni</h3>
<p>${a}: ____________________________ (persona di riferimento e contatto)</p>
<p class="doc-firma">Data ____________ &nbsp;&nbsp; Firma del dipendente per presa visione ________________________________</p>`;
  }

  /* Le condizioni d'uso di Easy (30/10/2026): chi chiede l'attivazione le
     accetta con una spunta; il database registra la versione (40). */
  function condizioni() {
    return `
<h2>Condizioni d’uso di Easy</h2>
<p class="doc-nota">Versione ${CONDIZIONI}</p>
<h3>1. Chi fornisce Easy</h3>
<p>Easy (easy.profarmer.it) è l’app per le presenze e i turni dei dipendenti delle aziende agricole, fornita da ${e(PF)} («Pro Farmer»).</p>
<h3>2. Chi può usarla</h3>
<p>Chiunque può creare un account. Easy si attiva per un’azienda solo dopo che Pro Farmer ha verificato che è cliente piùLact:
per i clienti piùLact è gratuita e senza limiti di dipendenti. Pro Farmer può rifiutare una richiesta, dicendone il motivo.
Chi chiede l’attivazione dichiara di poter agire per l’azienda (titolare o legale rappresentante).</p>
<h3>3. L’account</h3>
<p>E-mail e password sono personali. Il titolare invita i suoi dipendenti con la loro e-mail e risponde dell’uso che l’azienda fa dell’app.
Ognuno timbra solo per sé.</p>
<h3>4. I dati dei dipendenti</h3>
<p>L’azienda è titolare dei dati dei suoi dipendenti; Pro Farmer li tratta per suo conto come responsabile del trattamento,
secondo la nomina che il titolare accetta nell’app prima di cominciare; per assistenza Pro Farmer può consultare e correggere i dati, e ogni sua modifica resta registrata. L’azienda dà ai dipendenti l’informativa (il modello è nell’app)
e verifica con il suo consulente del lavoro che l’uso dell’app sia conforme alle norme sul lavoro.</p>
<h3>5. Il servizio</h3>
<p>Pro Farmer cura che Easy funzioni, ma non garantisce che sia sempre disponibile o senza errori. Il riepilogo del mese è un aiuto:
le paghe le controlla il consulente del lavoro. Senza rete le timbrature restano sul telefono e partono quando torna il segnale.</p>
<h3>6. Gratuità e cambiamenti</h3>
<p>Per i clienti piùLact Easy è gratuita. Se un’azienda smette di essere cliente piùLact, o se Pro Farmer cambia queste condizioni,
lo comunica con almeno 30 giorni di anticipo: l’azienda può esportare i suoi dati in ogni momento.</p>
<h3>7. Fine dell’uso</h3>
<p>Il titolare può smettere quando vuole scrivendo a info@profarmer.it; Pro Farmer può sospendere un account usato in modo scorretto.
Alla fine i dati si possono esportare per 30 giorni, poi si cancellano come previsto dalla nomina.</p>
<h3>8. Legge e foro</h3>
<p>Valgono la legge italiana e, per le aziende, il foro di Cremona.</p>`;
  }

  return { VERSIONE, CONDIZIONI, nomina, informativa, condizioni };
})();
