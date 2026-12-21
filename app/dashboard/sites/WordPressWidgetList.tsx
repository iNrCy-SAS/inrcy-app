import { useEffect, useMemo, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { TextPart } from "./wordPressText";
import css from "./WordPressManagement.module.css";

const keys = ["search","filter","all","none","clear","heading","copy","button","list","tab","accordion","slide","review","prices","image","box","other","name","description"] as const;
const labels: Record<string, string[]> = {
  fr: ["Rechercher un élément","Type de widget","Tous","Aucun élément trouvé","Tout afficher","Titre","Texte","Bouton","Liste","Onglet","Accordéon","Diapositive","Avis","Tarifs","Image","Encadré","Autre","Nom","Description"],
  en: ["Find an element","Widget type","All","No elements found","Show all","Heading","Text","Button","List","Tab","Accordion","Slide","Review","Prices","Image","Box","Other","Name","Description"],
  de: ["Element suchen","Widget-Typ","Alle","Kein Element gefunden","Alle anzeigen","Titel","Text","Schaltfläche","Liste","Tab","Akkordeon","Folie","Bewertung","Preise","Bild","Box","Sonstiges","Name","Beschreibung"],
  es: ["Buscar un elemento","Tipo de widget","Todos","Sin elementos","Mostrar todo","Título","Texto","Botón","Lista","Pestaña","Acordeón","Diapositiva","Reseña","Precios","Imagen","Cuadro","Otro","Nombre","Descripción"],
  it: ["Cerca un elemento","Tipo di widget","Tutti","Nessun elemento","Mostra tutto","Titolo","Testo","Pulsante","Elenco","Scheda","Fisarmonica","Diapositiva","Recensione","Prezzi","Immagine","Riquadro","Altro","Nome","Descrizione"],
  nl: ["Element zoeken","Widgettype","Alles","Geen elementen gevonden","Alles tonen","Kop","Tekst","Knop","Lijst","Tabblad","Accordeon","Dia","Recensie","Prijzen","Afbeelding","Kader","Overig","Naam","Beschrijving"],
  pt: ["Procurar elemento","Tipo de widget","Todos","Nenhum elemento","Mostrar tudo","Título","Texto","Botão","Lista","Separador","Acordeão","Diapositivo","Avaliação","Preços","Imagem","Caixa","Outro","Nome","Descrição"],
  tr: ["Öğe ara","Bileşen türü","Tümü","Öğe bulunamadı","Tümünü göster","Başlık","Metin","Düğme","Liste","Sekme","Akordeon","Slayt","Yorum","Fiyatlar","Görsel","Kutu","Diğer","Ad","Açıklama"],
  zh: ["查找元素","小工具类型","全部","未找到元素","显示全部","标题","文本","按钮","列表","选项卡","手风琴","幻灯片","评价","价格","图片","内容框","其他","姓名","描述"],
  th: ["ค้นหาองค์ประกอบ","ประเภทวิดเจ็ต","ทั้งหมด","ไม่พบองค์ประกอบ","แสดงทั้งหมด","หัวข้อ","ข้อความ","ปุ่ม","รายการ","แท็บ","แถบพับ","สไลด์","รีวิว","ราคา","รูปภาพ","กล่อง","อื่น ๆ","ชื่อ","คำอธิบาย"],
};
type Copy = Record<(typeof keys)[number], string>;
const groups: Record<string, keyof Copy> = {
  heading:"heading","e-heading":"heading","text-editor":"copy","e-paragraph":"copy",button:"button","e-button":"button",
  "icon-list":"list",tabs:"tab","nested-tabs":"tab",accordion:"accordion","nested-accordion":"accordion",toggle:"accordion",
  slides:"slide",testimonial:"review","testimonial-carousel":"review",reviews:"review","price-list":"prices","price-table":"prices",
  image:"image","image-box":"box","icon-box":"box","flip-box":"box","call-to-action":"box",alert:"box",
};
function copy(locale:string) {
  const values = labels[locale.split("-")[0]] ?? labels.en;
  return Object.fromEntries(keys.map((key,i) => [key,values[i]])) as Copy;
}
function describe(part:TextPart, c:Copy) {
  const type = part.widgetType;
  const field = part.elementorKey?.split(":")[1].split("__")[0] ?? "";
  const role = field.includes("button") ? c.button : /title|heading/u.test(field) ? c.heading :
    field.includes("name") ? c.name : field.includes("description") ? c.description : c.copy;
  const group = type && Object.hasOwn(groups,type) ? c[groups[type]] : type ? c.other : role;
  const label = group + (part.row ? " " + part.row : "") + (group !== role && group !== c.list ? " · " + role : "");
  return { group, label };
}

export function widgetFieldLabel(part: TextPart, locale: string) {
  return part.widgetType ? describe(part, copy(locale)).label : part.tag;
}

function simplify(value: string) {
  return value.normalize("NFD").replace(/\p{M}/gu,"").toLowerCase().replace(/[’']/gu," ");
}

type Props = {
  parts: TextPart[]; selected: number | null; draft: Record<number,string>; busy: boolean;
  onSelect: (index:number,fields:boolean)=>void;
};

export default function WordPressWidgetList({parts,selected,draft,busy,onSelect}: Props) {
  const locale=useLocale(), t=useTranslations("dashboard.siteWorkspace");
  const c=useMemo(()=>copy(locale),[locale]);
  const [query,setQuery]=useState(""), [filter,setFilter]=useState("");
  const list=useRef<HTMLDivElement>(null);
  const items=useMemo(()=>parts.map((part,index)=>{
    const text=draft[index] ?? (part.text || t("wpEmptyField"));
    const {group,label}=part.elementorKey ? describe(part,c) :
      {group:"",label:part.tag || t(`workspaceField_${part.field}`)};
    return {part,index,text,group,label,search:simplify([label,part.widgetType,text].join(" "))};
  }),[parts,draft,c,t]);
  const types=[...new Set(items.map(item=>item.group).filter(Boolean))];
  const searchable=types.length>0 && (items.length>6 || parts.some(part=>part.row));
  const terms=simplify(query).split(/\s+/u).filter(Boolean);
  const shown=items.filter(item=>(!filter || filter===item.group) && terms.every(term=>item.search.includes(term)));
  const reset=()=>{setFilter("");setQuery("");};
  useEffect(()=>{
    const node=list.current;
    if (!node) return;
    const active=node.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');
    if (!active) { node.scrollTop=0; return; }
    const bounds=node.getBoundingClientRect(), rect=active.getBoundingClientRect();
    if (rect.top<bounds.top || rect.bottom>bounds.bottom) node.scrollTop+=rect.top-bounds.top;
  },[selected,filter,query]);
  return <>
    {searchable && <div className={css.widgetSearch}>
      <input type="search" value={query} aria-label={c.search} placeholder={c.search}
        onChange={event=>setQuery(event.target.value)} />
      <select aria-label={c.filter} value={filter} onChange={event=>setFilter(event.target.value)}>
        <option value="">{c.all}</option>
        {types.map(type=><option key={type} value={type}>{type}</option>)}
      </select>
      <small role="status">{shown.length}/{items.length}</small>
    </div>}
    <div className={css.partList} ref={list} data-searchable={searchable} aria-label={t("wpSelect")} role="group">
      {!shown.length && <button type="button" onClick={reset}>{c.none} · {c.clear}</button>}
      {shown.map(({part,index,text,label})=><button type="button" key={part.elementorKey ?? index}
        aria-pressed={index===selected} disabled={busy} title={label+" · "+text}
        aria-label={part.elementorKey ? "Elementor "+(part.widgetType ? label+" · " : "")+text : undefined}
        onClick={()=>onSelect(index,true)}>
        {part.elementorKey ? <b className={css.elementorBadge} title="Elementor" aria-hidden="true">E</b> : <b>{label}</b>}
        <span>{part.widgetType && <small>{label}</small>}{text}</span>
      </button>)}
    </div>
  </>;
}
