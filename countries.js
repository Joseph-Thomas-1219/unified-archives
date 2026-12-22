// countries.js — the country where each result is KEPT (the holding
// institution), not what it is about. Used by the "Held in" filter.
// Every function returns a list (usually of one name), empty when unknown.

const UNITED_STATES = "United States";

// Europeana sends "country" as a list of English names, one per record in the
// records checked, e.g. ["Spain"]. It writes "United States of America", and
// uses "Europe" for some collections that aren't tied to one country.
function europeanaCountry(value) {
  const names = (Array.isArray(value) ? value : [value])
    .filter((name) => typeof name === "string" && name.trim())
    .map((name) => (name.trim() === "United States of America" ? UNITED_STATES : name.trim()));
  return [...new Set(names)];
}

// DPLA is American, but some of the collections it gathers are kept abroad
// (scans from HathiTrust, the Internet Archive and the Biodiversity Heritage
// Library), and its records don't name a country. So these are the libraries
// abroad found in DPLA's list of institutions; everything else counts as
// United States. Names are matched exactly, so that "Oxford College Library
// (Oxford, Ga.)" or "Cambridge Public Library" (Massachusetts) stay American.
const DPLA_ABROAD = {
  "United Kingdom": [
    "University of Oxford", "Wellcome Library", "Natural History Museum Library, London",
    "Royal College of Surgeons of England", "Royal College of Physicians, London",
    "Royal College of Physicians in Edinburgh", "University of Glasgow Library",
    "UCL Library Services, University College London (UCL)",
    "London School of Hygiene & Tropical Medicine Library & Archives Service",
    "King's College London, Foyle Special Collections Library", "University of Leeds Library",
    "University of Bristol", "University of Southampton", "Cambridge University Library",
    "Royal Botanic Gardens Kew, Library, Art & Archives", "Royal Botanic Garden Edinburgh",
    "National Library of Scotland", "Willan Library British Association of Dermatologists",
    "History of Modern Biomedicine Research Group", "Lyme Regis Museum", "UNEP-WCMC, Cambridge",
  ],
  "Canada": [
    "University of Alberta", "University of Alberta Library", "Alberta Legislature Library",
    "McGill University", "McGill University Library", "McMaster University", "Canadiana.org",
    "University of British Columbia Library", "Canadian Museum of Nature Library / Bibliothèque du Musée canadien de la nature",
    "Agriculture and Agri-Food Canada (AAFC)", "Library and Archives Canada - Bibliothèque et Archives Canada",
    "Gerstein - University of Toronto", "Dentistry - University of Toronto", "University of Toronto",
    "Toronto Public Library: Research and Reference Libraries", "Toronto Public Library : North York Central",
    "Roman Catholic Archdiocese of Toronto", "Royal Ontario Museum", "Vancouver Public Library",
    "Archives of Ontario", "Canadian Centre for Architecture", "University of Ottawa",
    "University of Western Ontario", "The University of Western Ontario, Western Archives",
    "Queen's University, W.D. Jordan Special Collections & Music Library",
    "Ryerson University Library Special Collections", "Brock University",
    "ASC - York University Libraries", "Scott - York University Libraries", "Frost - York University Libraries",
    "The ArQuives: Canada's LGBTQ2+ Archives", "Congregation of the Sisters of St. Joseph in Canada",
  ],
  "Spain": ["Universidad Complutense de Madrid", "Biblioteca de la Universidad de Sevilla", "Consejo Superior de Investigaciones Científicas"],
  "France": ["Bibliothèque interuniversitaire de santé (Paris)", "Bibliothèque nationale de France", "Bibliothèque Sainte-Geneviève", "Muséum national d'Histoire naturelle"],
  "Japan": ["Keio University"],
  "Lebanon": ["American University of Beirut"],
  "Australia": [
    "University of Queensland", "Museums Victoria", "Royal Botanic Gardens Victoria", "State Library of Victoria",
    "State Library of New South Wales", "South Australian Museum", "Australian Museum", "Western Australian Museum",
    "Queensland Museum", "Monash University Library Special Collections",
  ],
  "Germany": ["University Library Johann Christian Senckenberg", "Museum für Naturkunde, Berlin", "Staatliches Museum für Naturkunde"],
  "Mexico": ["Instituto de Ecología A.C", "Instituto de Biología UNAM", "Facultad de Ciencias, UNAM", "Universidad Autónoma de Nuevo León"],
};

// Every Toronto college library is written "University of Toronto - ...".
const TORONTO = "university of toronto - ";

const DPLA_ABROAD_BY_NAME = new Map(
  Object.entries(DPLA_ABROAD).flatMap(([country, names]) => names.map((name) => [name.toLowerCase(), country]))
);

function dplaCountry(institution) {
  const name = String(institution || "").trim().toLowerCase();
  if (name.startsWith(TORONTO)) return ["Canada"];
  return [DPLA_ABROAD_BY_NAME.get(name) || UNITED_STATES];
}

module.exports = { UNITED_STATES, europeanaCountry, dplaCountry };
