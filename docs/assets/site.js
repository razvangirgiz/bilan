"use strict";

const $ = id => document.getElementById(id);
const all = selector => [...document.querySelectorAll(selector)];
const storedLanguage = () => {
  try { return localStorage.getItem("bilan-lang"); } catch { return null; }
};
let language;
const text = (ro, en) => language === "ro" ? ro : en;
const locale = () => text("ro-RO", "en-GB");
const number = (amount, digits = 0) => amount.toLocaleString(locale(), {
  minimumFractionDigits: digits, maximumFractionDigits: digits,
});
const money = (amount, digits = 0) => number(amount, digits) + " RON";
const translations = all("[data-en]").map(el => [el, el.textContent, el.dataset.en]);

// The entire example is local. Calculate in bani, including the reserve.
const balance = 1264050;
const reserve = 200000;
const payday = 15; // 25 April, 15 days after the sample starts.
const events = [
  [2, -260000, "Chirie", "Rent"],
  [6, -45000, "Utilități", "Utilities"],
  [8, -9050, "Internet", "Internet"],
  [payday, 820000, "Salariu", "Salary"],
  [24, -180000, "Rată auto", "Car payment"],
  [28, -25000, "Asigurare", "Insurance"],
];
const activity = [
  [10, -14000, "Cafenea", "Coffee shop"],
  [8, -21900, "Transport", "Transport"],
  [6, -42900, "Cărți", "Books"],
  [5, -78150, "Supermarket", "Supermarket"],
  [4, -185000, "Reparații auto", "Car repairs"],
  [2, 820000, "Salariu", "Salary"],
];
const bills = -events.filter(([day]) => day < payday).reduce((sum, [,amount]) => sum + amount, 0);
const available = balance - bills - reserve;
const date = day => new Date(2026, 3, day).toLocaleDateString(locale(), {day:"numeric",month:"short"});
const forecast = Array.from({length:31}, (_,i) =>
  balance + events.reduce((n,[day,amount]) => n + (day <= i ? amount : 0),0));
const x = day => 8 + day / 30 * 404;
const high = Math.max(...forecast);
const low = Math.min(...forecast);
const y = day => 110 - (forecast[day] - low) * 94 / (high - low);

$("line").setAttribute("d",forecast.map((_,i) =>
  (i === 0 ? "M" : "L") + x(i) + " " + y(i)).join(" "));

function showDay() {
  const day = Number($("day").value);
  const event = events.find(([d]) => d === day);
  $("date").textContent = date(10 + day);
  $("point").setAttribute("cx",x(day));
  $("point").setAttribute("cy",y(day));
  $("close").textContent = money(forecast[day]/100,2);
  $("event").textContent = event
    ? text(event[2], event[3]) + " · " + (event[1] > 0 ? "+" : "") + money(event[1]/100,2)
    : text("Nicio plată programată.","No scheduled payments.");
  $("day").setAttribute("aria-valuetext",[$("date"),$("close"),$("event")].map(el=>el.textContent).join(", "));
}

function showPrice() {
  const price = Number($("price").value);
  const remaining = (available - price * 100) / 100;
  $("priceLabel").textContent = money(price);
  $("price").setAttribute("aria-valuetext",money(price));
  $("result").textContent = remaining < 0 ?
    text("Îți lipsesc " + money(-remaining), "You’re short by " + money(-remaining)) :
    text("Îți rămân " + money(remaining), money(remaining) + " left");
  $("reason").textContent = remaining < -reserve / 100
    ? text("Nici rezerva nu acoperă toate plățile programate.", "Even your reserve won’t cover all scheduled payments.")
    : remaining < 0
    ? text("La prețul acesta, ai folosi din rezervă.", "At this price you would dip into your reserve.")
    : text("Plățile și rezerva sunt acoperite până pe 25 aprilie.", "Your payments and reserve are covered until 25 April.");
  $("result").parentElement.classList.toggle("shortfall", remaining < 0);
  showAnswer();
}

const normalized = str => str.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"");
function showActivity() {
  const needle = normalized($("find").value.trim());
  const rows = activity.filter(([, ,ro,en]) => normalized(text(ro,en)).includes(needle));
  $("rows").replaceChildren(...rows.map(([day,amount,ro,en]) => {
    const row = document.createElement("li");
    for (const value of [date(day),text(ro,en), (amount > 0 ? "+" : "") + money(amount/100,2)]) {
      const col = document.createElement("span");
      col.textContent = value;
      row.append(col);
    }
    return row;
  }));
  $("matches").textContent = rows.length > 0 ? "" : text("Nu am găsit tranzacții.","No matching transactions.");
}

function showAnswer() {
  const items = events.filter(([day]) => day < payday).map(([,sum,ro,en]) =>
    text(ro,en) + " " + money(-sum / 100,2)).join(", ");
  const largest = activity.reduce((a,b) => a[1] < b[1] ? a : b);
  const answers = {
    upcoming: [items + ". Total " + money(bills/100,2) + ".", "cashflow_forecast"],
    biggest: [text(largest[2],largest[3]) + " · " + money(-largest[1]/100) + " · " + date(largest[0]) + ".", "transactions"],
    buy: [text("La un preț de ", "At a price of ") + $("priceLabel").textContent + ". " + $("result").textContent + ". " + $("reason").textContent, "can_afford"],
  };
  const [answer, tool] = answers[$("question").value];
  $("answer").textContent = answer;
  $("tool").textContent = text(
    "Exemplu cu date fictive. În aplicație, asistentul poate folosi instrumentul MCP ",
    "Fictional example. In the app, the assistant can use the MCP tool "
  ) + tool + ".";
}

let copyTimer;
function chooseLanguage(next) {
  language = next;
  document.documentElement.lang = next;
  translations.forEach(([el,ro,en]) => { el.textContent = text(ro,en); });
  all("[data-lang]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.lang === next)));
  document.title = "bilan · " + document.querySelector("h1").textContent;
  $("menu").setAttribute("aria-label",text("Meniu","Menu"));
  $("find").placeholder = text("Caută o tranzacție…","Find a transaction…");
  $("find").setAttribute("aria-label",text("Caută în tranzacțiile fictive","Search demo transactions"));
  $("available").textContent = number(available/100);
  $("balance").textContent = number(balance/100,2);
  $("bills").textContent = "−" + number(bills/100,2);
  $("reserve").textContent = "−" + number(reserve/100,2);
  $("maxPrice").textContent = money(Number($("price").max));
  $("copied").textContent = "";
  showActivity();
  showPrice();
  showDay();
}

function setMenu(open) {
  $("header").classList.toggle("expanded", open);
  $("menu").setAttribute("aria-expanded",String(open));
}
$("menu").addEventListener("click", () => setMenu(!$("header").classList.contains("expanded")));
document.addEventListener("click", e => { if (!e.target.closest("#menu")) setMenu(false); });
document.addEventListener("keydown", e => {
  if (e.key === "Escape" && $("header").classList.contains("expanded")) {
    setMenu(false);
    $("menu").focus();
  }
});
all("[data-lang]").forEach(btn => btn.addEventListener("click", () => {
  chooseLanguage(btn.dataset.lang);
  try { localStorage.setItem("bilan-lang",language); } catch { /* private browsing */ }
}));
all("[data-demo]").forEach(btn => btn.addEventListener("click", () => {
  all("[data-demo]").forEach(b => {
    $(b.dataset.demo).hidden = b !== btn;
    b.setAttribute("aria-pressed",String(b === btn));
  });
}));
$("find").addEventListener("input",showActivity);
$("price").addEventListener("input",showPrice);
$("day").addEventListener("input",showDay);
$("question").addEventListener("change",showAnswer);
$("copy").addEventListener("click",async () => {
  clearTimeout(copyTimer);
  try {
    await navigator.clipboard.writeText($("command").textContent);
    $("copied").textContent = text("Am copiat comenzile.","Commands copied.");
    copyTimer = setTimeout(()=> { $("copied").textContent = ""; },3000);
  } catch {
    const range = document.createRange();
    range.selectNodeContents($("command"));
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    $("copied").textContent = text("Copiază selecția cu ⌘C sau Ctrl+C.", "Copy the selection with ⌘C or Ctrl+C.");
  }
});
const preset = storedLanguage();
chooseLanguage(["ro","en"].includes(preset) ? preset : (navigator.language.startsWith("ro") ? "ro" : "en"));
