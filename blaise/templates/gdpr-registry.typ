// gdpr-registry.typ — Registro dei trattamenti (GDPR art. 30).
// Skeleton reale del primo documento di compliance: struttura e interpolazioni
// definitive, contenuto editoriale arricchito in P5.
//
// Contratto dati: il payload della richiesta di generazione arriva come JSON
// in sys.inputs.payload — chiavi attestate: tenant_name, generated_by, rows[]
// con treatment/purpose. Il brick passa SEMPRE l'intero payload serializzato:
// il template decide cosa rendere, mai il brick.

#let data = json.decode(sys.inputs.at("payload", default: "{}"))
#let tenant = data.at("tenant_name", default: "—")
#let author = data.at("generated_by", default: "—")
#let treatments = data.at("rows", default: ())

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
)

#v(8pt)

= Attività di trattamento

#if treatments.len() == 0 [
  #text(style: "italic")[Nessuna attività di trattamento registrata.]
] else [
  #table(
    columns: (1fr, 1fr),
    stroke: 0.5pt + luma(200),
    inset: 6pt,
    fill: (x, y) => if y == 0 { luma(230) },
    [*Trattamento*], [*Finalità*],
    ..treatments.map(row => (
      [#row.at("treatment", default: "—")],
      [#row.at("purpose", default: "—")],
    )).flatten()
  )
]

#v(8pt)

= Conservazione e revisione

Il presente registro è mantenuto aggiornato dal titolare e revisionato a ogni
modifica sostanziale delle attività di trattamento. Il documento è prodotto
in formato PDF/A per la conservazione a lungo termine ai sensi della normativa
vigente.
