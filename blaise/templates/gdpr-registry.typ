// gdpr-registry.typ — Registro dei trattamenti (GDPR art. 30).
//
// Contratto dati — DUE input, due verità distinte:
//   sys.inputs.payload    — la verità del RICHIEDENTE (tenant_name, generated_by),
//                           serializzata dal brick così come arriva.
//   sys.inputs.federation — la verità della PIATTAFORMA, assemblata dal brick
//                           al momento del render (chiave assembly: registry-federation):
//                           l'inventario dei dati personali come la flotta lo
//                           DICHIARA alla registrazione (fieldsecurity), più i
//                           fatti del titolare dichiarati in configurazione.
// Il template decide cosa rendere — mai il brick. Ciò che manca rende uno
// stato vuoto onesto: un artefatto di compliance non inventa mai contenuto.

#let data = json.decode(sys.inputs.at("payload", default: "{}"))
#let fed = json.decode(sys.inputs.at("federation", default: "null"))
#let tenant = data.at("tenant_name", default: "—")
#let author = data.at("generated_by", default: "—")

#let inventory = if fed == none { () } else { fed.at("inventory", default: ()) }
#let controller = if fed == none { none } else { fed.at("controller", default: none) }
#let censused = if fed == none { 0 } else { fed.at("censused_services", default: 0) }

#set document(
  title: "Registro dei trattamenti",
  author: "Primebrick",
  date: auto,
)
#set page(
  paper: "a4",
  margin: (x: 2cm, y: 2.5cm),
  numbering: "1 / 1",
  footer: context {
    set text(size: 8pt, fill: luma(120))
    [Generato da Primebrick Blaise — #datetime.today().display("[day]/[month]/[year]")]
    h(1fr)
    counter(page).display("1 / 1", both: true)
  },
)
#set text(size: 10pt, lang: "it")
#set heading(numbering: "1.1")

#align(center)[
  #text(size: 16pt, weight: "bold")[Registro delle attività di trattamento]
  #v(4pt)
  #text(size: 10pt)[Art. 30 GDPR — Regolamento (UE) 2016/679]
]

#v(12pt)

= Titolare del trattamento

#table(
  columns: (auto, 1fr),
  stroke: 0.5pt + luma(200),
  inset: 6pt,
  [Organizzazione], [#tenant],
  [Referente registro], [#author],
  [Contatto del titolare], [#if controller != none and controller.at("contact", default: none) != none [#controller.at("contact")] else [#text(style: "italic")[non dichiarato in configurazione — da completare a cura del titolare]]],
  [Responsabile della protezione dei dati], [#if controller != none and controller.at("dpo", default: none) != none [#controller.at("dpo")] else [#text(style: "italic")[non nominato o non dichiarato in configurazione]]],
)

#v(8pt)

= Inventario dei dati personali trattati

Il presente inventario è prodotto per federazione automatica: ogni modulo
della piattaforma dichiara alla registrazione quali dati personali tratta
(censimento delle colonne protette), e questo documento rende quella
dichiarazione senza mediazione manuale. Servizi censiti: #censused.

#if inventory.len() == 0 [
  #text(style: "italic")[Nessun dato personale dichiarato dai servizi della piattaforma al momento della generazione.]
] else [
  #table(
    columns: (auto, auto, 1fr),
    stroke: 0.5pt + luma(200),
    inset: 6pt,
    fill: (x, y) => if y == 0 { luma(230) },
    [*Modulo*], [*Insieme di dati*], [*Dati personali trattati*],
    ..inventory.map(svc => svc.at("entities", default: ()).map(e => (
      [#svc.at("service", default: "—")],
      [#e.at("entity", default: "—")],
      [#e.at("columns", default: ()).join(", ")],
    ))).flatten()
  )
]

#v(8pt)

= Misure tecniche di protezione

Ai sensi dell'art. 32, paragrafo 1, lettera b), il presente registro documenta
la misura tecnica applicata su ciascun insieme di dati censito: i dati
personali elencati sono dichiarati colonne protette del modulo titolare, con
accesso regolato dal controllo degli accessi della piattaforma a livello di
singola colonna. L'elenco della sezione 2 costituisce quindi anche l'evidenza
della copertura della misura: ogni dato personale censito è coperto per
costruzione.

#v(8pt)

= Conservazione e revisione

Il presente registro è mantenuto aggiornato dal titolare e revisionato a ogni
modifica sostanziale delle attività di trattamento. La rigenerazione del
documento produce una nuova versione conservata nella catena di versionamento
della piattaforma. Il documento è prodotto in formato PDF/A per la
conservazione a lungo termine ai sensi della normativa vigente.
