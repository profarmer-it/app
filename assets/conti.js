/* ============================================================================
   App Pro Farmer · i conti di Presenze e turni (dal 29/10/2026)
   ----------------------------------------------------------------------------
   Dalle timbrature valide e dalle assenze approvate fa il foglio ore del mese:
   per persona e giorno, entrate e uscite, ore, ordinario, straordinario e la
   causale delle assenze. Lo usano l'app, la demo e l'Excel per il consulente.
   Tutte le ore sono dell'Italia (Europe/Rome), qualunque sia il telefono.

   Regole (decise per azienda dal titolare, pf_aziende):
     - una coppia entrata → uscita vale per il giorno dell'entrata, se l'uscita
       arriva entro le ore di contratto + 5 (con 9 ore: 14); un'entrata senza
       uscita resta «uscita mancante» (Giulio, 20/12/2026);
     - oltre «pausa_dopo_ore» nel giorno si tolgono «pausa_minuti»;
     - straordinario = ore del giorno oltre l'orario di contratto (ore_giorno);
     - nei giorni di ferie, riposo e malattia non si contano ore ordinarie;
       il permesso a ore si somma a parte.
   ========================================================================== */

const Conti = (() => {
  const FUSO = 'Europe/Rome';
  const fmt = new Intl.DateTimeFormat('sv-SE', { timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });

  // '2026-10-29T04:58:00Z' → { giorno: '2026-10-29', ora: '05:58' }
  function roma(iso) {
    const s = fmt.format(new Date(iso)).replace(',', '');
    return { giorno: s.slice(0, 10), ora: s.slice(11, 16) };
  }
  const oggi = () => roma(new Date().toISOString()).giorno;

  function giorniDelMese(mese) {            // mese = 'YYYY-MM'
    const [a, m] = mese.split('-').map(Number);
    const n = new Date(Date.UTC(a, m, 0)).getUTCDate();
    return Array.from({ length: n }, (_, i) => `${mese}-${String(i + 1).padStart(2, '0')}`);
  }
  const giornoSettimana = g => { const d = new Date(g + 'T12:00:00Z').getUTCDay(); return d === 0 ? 7 : d; };
  const piuGiorni = (g, n) => { const d = new Date(g + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const lunediDi = g => piuGiorni(g, 1 - giornoSettimana(g));

  // al minuto: le righe e i totali tornano (30 giorni da 7:20 = 220:00, non 219:54) (20/12/2026)
  const ore = n => Math.round(n * 60) / 60;
  // l'orario di contratto: 0 vale 0, vuoto vale 9 (20/12/2026)
  const contratto = p => { const v = p && p.ore_giorno; const n = Number(v); return v != null && v !== '' && isFinite(n) ? n : 9; };
  // un'entrata resta aperta al massimo ore di contratto + 5: poi l'uscita manca (Giulio, 20/12/2026)
  const apertaMs = p => (contratto(p) + 5) * 3600e3;
  function hhmm(n) {                        // 7.5 → '7:30'
    if (!n) return '0:00';
    const m = Math.round(Math.abs(n) * 60);
    return (n < 0 ? '−' : '') + Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0');
  }

  // Le timbrature che valgono (il titolare le riceve tutte, anche quelle corrette).
  const valide = t => t.filter(x => x.valida !== false);

  /* Le coppie entrata/uscita di una persona, in ordine. */
  function coppie(timbrature, limite = 14 * 3600e3) {
    const t = valide(timbrature).slice().sort((a, b) => a.quando.localeCompare(b.quando));
    const out = [];
    let aperta = null;
    for (const x of t) {
      if (x.verso === 'entrata') {
        if (aperta) out.push({ entrata: aperta, uscita: null });   // due entrate di fila: la prima resta senza uscita
        aperta = x;
      } else if (aperta && (new Date(x.quando) - new Date(aperta.quando)) <= limite) {
        out.push({ entrata: aperta, uscita: x });
        aperta = null;
      } else {
        // uscita senza entrata, o oltre il limite: l'entrata resta senza uscita (non sparisce) (20/12/2026)
        if (aperta) out.push({ entrata: aperta, uscita: null });
        out.push({ entrata: null, uscita: x });
        aperta = null;
      }
    }
    if (aperta) out.push({ entrata: aperta, uscita: null });
    return out;
  }

  /* Le assenze approvate di una persona, giorno per giorno. */
  function assenzeGiorno(assenze, personaId) {
    const m = {};
    for (const a of assenze) {
      if (a.persona !== personaId || a.stato !== 'approvata') continue;
      for (let g = a.dal; g <= a.al; g = piuGiorni(g, 1)) {
        (m[g] = m[g] || []).push(a);
      }
    }
    return m;
  }

  /* Il foglio ore di una persona in un mese. */
  function foglio(persona, timbrature, assenze, regole, mese) {
    const mie = timbrature.filter(t => t.persona === persona.id);
    const perGiorno = {};
    for (const c of coppie(mie, apertaMs(persona))) {
      const rif = c.entrata || c.uscita;
      const g = roma(rif.quando).giorno;
      (perGiorno[g] = perGiorno[g] || []).push(c);
    }
    const ass = assenzeGiorno(assenze, persona.id);
    // 9 ore come nel contatore e nell'«oltre l'orario»; pausa_dopo_ore 0 vale 0 (20/12/2026)
    const orario = contratto(persona);
    const pausaDopo = regole.pausa_dopo_ore == null || regole.pausa_dopo_ore === '' ? 6 : Number(regole.pausa_dopo_ore);
    const pausaMin = Number(regole.pausa_minuti || 0);

    const giorni = giorniDelMese(mese).map(g => {
      const cc = perGiorno[g] || [];
      let lavoro = 0, mancante = false, tratto = 0;
      for (const c of cc) {
        if (c.entrata && c.uscita) {
          const h = (new Date(c.uscita.quando) - new Date(c.entrata.quando)) / 3600e3;
          lavoro += h; tratto = Math.max(tratto, h);
        }
        // chi è dentro adesso non ha ancora l'uscita: manca solo dopo ore di contratto + 5
        else if (c.uscita || Date.now() - new Date(c.entrata.quando) > apertaMs(persona)) mancante = true;
      }
      // la pausa si toglie solo se un tratto di lavoro senza uscite supera la soglia: nei turni
      // spezzati (5-9 e 16-20) la pausa c'è già stata fra i due pezzi (20/12/2026)
      const pausa = pausaMin && tratto > pausaDopo ? Math.min(pausaMin / 60, lavoro) : 0;
      lavoro = Math.max(0, lavoro - pausa);
      const aa = ass[g] || [];
      const intera = aa.find(a => a.tipo !== 'permesso');
      const permesso = aa.filter(a => a.tipo === 'permesso').reduce((s, a) => s + Number(a.ore || 0), 0);
      const ordinario = intera ? 0 : Math.min(lavoro, orario);
      const straordinario = intera ? lavoro : Math.max(0, lavoro - orario);
      return {
        giorno: g, coppie: cc.map(c => ({
          entrata: c.entrata && roma(c.entrata.quando).ora, uscita: c.uscita && roma(c.uscita.quando).ora,
          modo: (c.entrata || c.uscita).modo,
          telefono: [c.entrata, c.uscita].some(x => x && x.ora_telefono)   // fatta senza rete (103)
        })),
        lavoro: ore(lavoro), pausa: ore(pausa), ordinario: ore(ordinario), straordinario: ore(straordinario),
        causale: intera ? intera.tipo : (permesso ? 'permesso' : (lavoro ? 'ordinario' : '')),
        permesso: ore(permesso), mancante,
        manca: mancante ? (cc.some(c => !c.entrata) ? 'entrata' : 'uscita') : ''
      };
    });
    const somma = k => ore(giorni.reduce((s, d) => s + d[k], 0));
    const conta = tipo => giorni.filter(d => d.causale === tipo).length;
    return {
      persona, giorni,
      totale: {
        lavoro: somma('lavoro'), ordinario: somma('ordinario'), straordinario: somma('straordinario'),
        permesso: somma('permesso'), ferie: conta('ferie'), riposo: conta('riposo'), malattia: conta('malattia'),
        presenze: giorni.filter(d => d.lavoro > 0).length, mancanti: giorni.filter(d => d.mancante).length
      }
    };
  }

  /* Chi è dentro adesso: l'ultima timbratura valida è un'entrata di meno di ore di contratto + 5
     (con 9 ore: 14). Dopo, l'app torna a «Entrata» e l'uscita risulta mancante (Giulio, 20/12/2026). */
  function dentro(timbrature, personaId, persona) {
    const t = valide(timbrature).filter(x => x.persona === personaId).sort((a, b) => b.quando.localeCompare(a.quando))[0];
    return t && t.verso === 'entrata' && (Date.now() - new Date(t.quando)) < apertaMs(persona) ? t : null;
  }

  /* I turni che valgono in un giorno: quelli del giorno preciso sostituiscono i ricorrenti. */
  function turniDelGiorno(turni, personaId, g) {
    const precisi = turni.filter(u => u.persona === personaId && u.giorno === g);
    const lista = precisi.length ? precisi
      : turni.filter(u => u.persona === personaId && u.giorno_settimana === giornoSettimana(g));
    return lista.filter(u => u.mansione !== 'riposo').sort((a, b) => (a.inizio || '').localeCompare(b.inizio || ''));
  }

  /* La durata del turno di un giorno, in minuti (dal 31/10/2026): la somma dei
     turni segnati quel giorno; senza turni, l'orario della persona (ore_giorno,
     9 ore per tutti all'inizio). Serve al contatore e all'«oltre l'orario». */
  const minuti = hm => { const [h, m] = String(hm || '0:0').split(':').map(Number); return h * 60 + (m || 0); };
  function durataTurno(persona, turni, g) {
    const lista = turniDelGiorno(turni || [], persona.id, g).filter(u => u.inizio && u.fine);
    // con le ore vere: nella notte del cambio d'ora un 22-06 dura 7 o 9 ore (20/12/2026)
    if (lista.length) return lista.reduce((n, u) => {
      const a = istante(g, String(u.inizio).slice(0, 5)); let b = istante(g, String(u.fine).slice(0, 5));
      if (b <= a) b = istante(piuGiorni(g, 1), String(u.fine).slice(0, 5));
      return n + Math.round((b - a) / 60000);
    }, 0);
    return Math.round(contratto(persona) * 60);
  }
  // L'istante di un'ora italiana: istante('2026-11-03', '09:00') → Date
  // Il fuso si calcola due volte, sull'istante già corretto: così è giusto anche nelle notti del cambio d'ora (20/12/2026)
  function istante(g, hm) {
    const base = Date.parse(`${g}T${String(hm).slice(0, 5)}:00Z`);
    const scarto = t => { const r = roma(new Date(t).toISOString()); return Date.parse(`${r.giorno}T${r.ora}:00Z`) - t; };
    let t = base - scarto(base);
    t = base - scarto(t);
    return new Date(t);
  }
  /* Il pezzo di turno di un'entrata (dal 3/11/2026): nei turni spezzati
     (mungitura 5-9 e 16-20) conta quello che comincia più vicino all'entrata,
     non la somma della giornata. null se quel giorno non ci sono turni. */
  function pezzo(persona, turni, entrataIso) {
    const g0 = roma(entrataIso).giorno, e = new Date(entrataIso);
    // anche i turni del giorno prima e dopo, se cominciano entro 3 ore dall'entrata: chi entra alle 23:50
    // per il turno 00-06, o alle 0:10 per il 22-06 della sera prima (20/12/2026, come pf_minuti_oltre del 104)
    const lista = [-1, 0, 1].flatMap(d => {
      const g = piuGiorni(g0, d);
      return turniDelGiorno(turni || [], persona.id, g).filter(u => u.inizio && u.fine).map(u => {
        const inizio = istante(g, String(u.inizio).slice(0, 5));
        let fine = istante(g, String(u.fine).slice(0, 5));
        if (fine <= inizio) fine = istante(piuGiorni(g, 1), String(u.fine).slice(0, 5));   // turno di notte, anche col cambio d'ora
        return { inizio, fine, durata: Math.round((fine - inizio) / 60000), d };
      });
    }).filter(x => x.d === 0 || Math.abs(x.inizio - e) <= 3 * 3600e3);
    // solo i pezzi non ancora finiti all'entrata (controllo 19/11/2026, 87): se non ce n'è, vale l'orario della persona
    // a pari distanza il pezzo che finisce dopo, come nel database (pf_minuti_oltre)
    return lista.filter(x => x.fine > e).sort((a, b) => Math.abs(a.inizio - e) - Math.abs(b.inizio - e) || b.fine - a.fine)[0] || null;
  }
  /* I minuti oltre il turno di un'uscita (o di adesso, se è ancora dentro):
     null se non c'è l'entrata. Con un turno segnato: i minuti dopo la sua
     fine; senza: la presenza oltre l'orario della persona. */
  const TOLLERANZA = 15;                    // sotto i 15 minuti non si segnala
  function oltre(timbrature, persona, turni, uscita, azienda) {
    const fine = uscita ? new Date(uscita.quando) : new Date();
    const entrata = valide(timbrature).filter(x => x.persona === persona.id && x.verso === 'entrata' && new Date(x.quando) < fine
      && (fine - new Date(x.quando)) <= apertaMs(persona)).sort((a, b) => b.quando.localeCompare(a.quando))[0];
    if (!entrata) return null;
    if (uscita && valide(timbrature).some(x => x.persona === persona.id && x.verso === 'uscita' && x.quando > entrata.quando && x.quando < uscita.quando)) return null;
    const presenza = Math.floor((fine - new Date(entrata.quando)) / 60000);
    const p = pezzo(persona, turni, entrata.quando);
    const durata = p ? p.durata : Math.round(contratto(persona) * 60);
    // senza turni la pausa (se l'azienda la segna) non conta come «oltre l'orario», come nel cruscotto (20/12/2026)
    const pmin = azienda && Number(azienda.pausa_minuti) > 0 ? Number(azienda.pausa_minuti) : 0;
    const pdopo = azienda && azienda.pausa_dopo_ore != null ? Number(azienda.pausa_dopo_ore) : 6;
    const pausa = !p && pmin && presenza > pdopo * 60 ? pmin : 0;
    const termine = p ? p.fine : new Date(new Date(entrata.quando).getTime() + (durata + pausa) * 60000);
    return { entrata, presenza, durata, fine: termine, minuti: Math.floor((fine - termine) / 60000) };
  }
  // 155 → '2 h 35 min'
  const durataTesto = m => { m = Math.max(0, Math.round(m)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`; };

  return { roma, oggi, giorniDelMese, giornoSettimana, piuGiorni, lunediDi, coppie, foglio, dentro,
    turniDelGiorno, hhmm, ore, valide, contratto, apertaMs, durataTurno, pezzo, oltre, durataTesto, istante, TOLLERANZA };
})();
