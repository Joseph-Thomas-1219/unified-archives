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

// DPLA is American, and its records don't name a country. But three of the
// collections it gathers from include scans held by libraries abroad:
// HathiTrust, the Internet Archive and the Biodiversity Heritage Library. So:
//   - a holder abroad in the table below gets that country;
//   - an American holder in those three collections must be in the US row;
//   - any other holder in those three is left unknown ("Not stated"), since
//     the lists are partial;
//   - everything from DPLA's other providers counts as United States.
// Names are matched exactly, so that "Oxford College Library (Oxford, Ga.)"
// or "Cambridge Public Library" (Massachusetts) aren't taken for English ones.
const MIXED_PROVIDERS = ["hathitrust", "internet archive", "biodiversity heritage library"];

// American holders seen in those three collections' lists of institutions.
const US_IN_MIXED = `
University of Michigan|Harvard University|University of Illinois|University of California|
Cornell University|University of Minnesota|Princeton University|University of Wisconsin|
Library of Congress|University of Chicago|Columbia University|Ohio State University|
Penn State University|University of Virginia|Getty Research Institute|Northwestern University|
Indiana University|Purdue University|University of North Carolina|Princeton Theological Seminary|
University of Iowa|Rutgers University|Yale University|University of Texas|University of Florida|
University of Colorado|Duke University|Michigan State University|Georgetown University|Boston College|
University of Connecticut|Emory University|University of Missouri - Columbia|
North Carolina State University|University of California San Francisco|University of Massachusetts|
Tufts University|University of Washington|University at Buffalo|Clark Art Institute|
University of Maryland, College Park|Wake Forest University|University of Notre Dame|
University of Delaware|University of Pennsylvania|University of Miami|Oklahoma State University|
University of South Carolina|Texas State University|Temple University|Columbia University Libraries|
University of Tulsa|New York University|Haverford College|University of Nebraska-Lincoln|
U.S. Department of Agriculture, National Agricultural Library|Smithsonian Libraries and Archives|
Smithsonian Institution|Smithsonian Institution Archives|MBLWHOI Library|
Harvard University, Museum of Comparative Zoology, Ernst Mayr Library|
Harvard University Botany Libraries|University of California Libraries|
New York Botanical Garden, LuEsther T. Mertz Library|
Missouri Botanical Garden, Peter H. Raven Library|American Museum of Natural History Library|
University Library, University of Illinois Urbana Champaign|Cornell University Library|
California Academy of Sciences|Montana State Library|NCSU Libraries|UMass Amherst Libraries|
Field Museum of Natural History Library|Field Museum of Natural History|Bureau of Land Management|
University of Florida, George A. Smathers Libraries|Research Library, The Getty Research Institute|
John Carter Brown Library|University of New Hampshire Library|Naval Postgraduate School|
University of Connecticut Libraries|Wellesley College Library|
Academy of Natural Sciences of Drexel University, Library and Archives|Harold B. Lee Library|
University of California, Davis Libraries|Chicago Botanic Garden, Lenhardt Library|
University of Pittsburgh Library System|Francis A. Countway Library of Medicine|
Peabody Museum of Natural History, Yale University|Duke University Libraries|The Newberry Library|
Newberry Library|United States Geological Survey Libraries Program|San Francisco Public Library|
Boston College Libraries|University of South Florida Libraries|Clemson University Libraries|
Phillips Library at The Peabody Essex Museum|National Library of Medicine|
U.S. National Library of Medicine|University of Texas Libraries|Lloyd Library and Museum|
San Diego Natural History Museum Research Library|Brooklyn Botanic Garden|Dumbarton Oaks|NIH Library|
John Adams Library at the Boston Public Library|The Bancroft Library|
West Virginia University Libraries|State Library of North Carolina|
Natural History Museum of Los Angeles County|Yale Cushing-Whitney Medical Library|
Arnold Arboretum of Harvard University|The Johns Hopkins University Sheridan Libraries|
San Diego Zoo Global Library & Archives|Tisch Library|
Univ. of Mass Medical School, Lamar Soutter Library|California State Library|Brown University Library|
Mugar Memorial Library, Boston University|Brandeis University Libraries|
The New York Academy of Medicine|Emory University, Pitts Theology Library|
The Ohio State University Library|Emory University, Robert W. Woodruff Library|
Law Library, University of North Carolina at Chapel Hill|UCLA Library, Preservation Department|
State Library of Pennsylvania|Williams College Libraries|Rutgers University Libraries|
Tulane University|U.S. Government Printing Office|Boston University Libraries|
Fordham University Libraries|Harry Ransom Center, University of Texas at Austin|
National Yiddish Book Center|State Library of Massachusetts|University of Illinois at Chicago|
Abraham Lincoln Presidential Library|MIT Libraries|
Museum of Vertebrate Zoology, University of California, Berkeley|The Metropolitan Museum of Art|
Boston Public Library|Northeastern University, Snell Library|Internet Archive|
American Printing House for the Blind|Massachusetts Archives|Metropolitan Museum of Art|
Mattapoisett Free Public Library|Cambridge Public Library|Public Library of Brookline|
Middleborough Public Library|Wayland Free Public Library|Bellingham Public Library|
Monterey Public Library|Sharon Public Library|Somerville Public Library|Stoneham Public Library|
Robbins Memorial Library|Newton Free Library|The William Morris Hunt Memorial Library|
Lucius Beebe Memorial Library|Beverly Public Library|Walpole Historical Society|
Needham Free Public Library|Chelmsford Public Library|Ipswich Public Library|
Wilmington Memorial Library|Saugus Public Library|Plymouth Public Library|Fitchburg Public Library|
Belmont Public Library|North Andover Historical Society|Melrose Public Library|Reading Public Library|
Thayer Public Library|Agawam Public Library|Hamilton Historical Society|Winchester Public Library|
Brooks Free Library|Flint Public Library|Swampscott Public Library|Palmer Public Library|
Duxbury Free Library|Mansfield Public Library|Billerica Public Library|
Gloucester Lyceum and Sawyer Free Library|Carver Public Library|Brimfield Public Library|
Weston Public Library|Falmouth Public Library|Lexington High School|North Adams Public Library|
Town of Fairhaven, Massachusetts|Hadley Public Library|Turner Free Library|
Easton Historical Society & Museum|Whately Historical Society|Jonathan Bourne Public Library|
Lawrence Public Library|West Springfield Historical Commission|Town of Merrimac|
Westhampton Public Library|Town of Boxford|Woburn Public Library|Norwood High School Library|
Canton Public Library|Turner Falls High School|Leominster Public Library|Berkley Public Library|
West Bridgewater Public Library|Lincoln Public Library|Annisquam Historical Society|
Millis Public Library|Town of Northfield|Tyngsborough Public Library|East Bridgewater Public Library|
Newburyport Public Library|The English High School|Attleboro Public Library|Malden Public Library|
Norwell Public Library|Plainville Public Library|Burlington Public Library|
Town of Wayland Board of Assessors|Bigelow Free Public Library|Dighton Public Library|
Eastham Public Library|Flint Memorial Library|Maynard Public Library|Simon Fairfield Public Library|
Attleboro High School|Frederick E. Parlin Memorial Library|
Medford High and Vocational Technical High School|Amherst Regional High School Library|
Oxford Free Public Library|Wilbraham Public Library|Cary Memorial Library|Dedham High School Library|
Charlton Public Library|Framingham Public Library|Barnstable High School-Innovation Learning Library|
Winthrop Public Library|Franklin High School|Walpole High School|Hubbard Memorial Library|
Nevins Memorial Library|Taft Public Library|Abington Public Library|Cathedral High School|
Holbrook Junior-Senior High School|Sharon High School|Stoughton Public Library|Hingham Public Library|
Beaman Memorial Library|Morrill Memorial Library|
Southeastern Regional Vocational Technical High School|Medfield Public Library|
Saint John's High School|Salem High School|Shrewsbury Public Library|Somerset Public Library|
Westwood Public Library|Medfield Historical Society|
Westborough High School, Dr. Edward E. Kelleher Library Media Center|Swansea Public Library|
Weston High School|Brighton High School Library|North Attleboro High School|Westport High School|
Ventress Memorial Library|Holmes Public Library|Lowell High School|Tantasqua Regional High School|
Whitman Public Library|Grafton Public Library|Greater Lowell Technical High School|
Bedford Public Library|Paul Pratt Memorial Library|Chelsea Public Library|Worcester Public Library|
Wachusett Regional High School|Avon Middle High School Library|Sacred Heart High School|
Town of Orange|Bishop Fenwick High School|East Longmeadow Public Library|Granville Public Library|
Hyde Park Historical Society|Malden Catholic High School|Marlborough Public Library|
Hatfield Public Library|Martha's Vineyard Regional High School|Bishop Feehan High School|
Charlestown High School|Thomas Crane Public Library|Topsfield Historical Society|Town of Westford|
Sutton Public Library|Chicopee Comprehensive High School Library|Manchester-by-the-Sea Public Library|
Acton Memorial Library|Brockton Public Library|Monson Free Library|Montana Historical Society|
Town of Milton|Town of Winthrop|East Bridgewater High School Library|Greenfield Public Library|
Montachusett Regional Vocational Technical High School|Brookline High School|
Griswold Memorial Library|Leicester High School|Tri-County Regional Vocational Technical High School|
Seekonk Public Library|Fiske Public Library|Oak Bluffs Public Library|
Kim Barrett Memorial Library, Hospital for Special Surgery|Lynnfield Public Library|
East Bridgewater Jr./Sr. High School Library|Roslindale Historical Society|Town of Wenham|
Town of Belchertown|West Roxbury High School|Eldredge Public Library|Raynham Public Library|
Woods Memorial Library|Barre Historical Society|Truro Historical Society|
Melrose High School Library Resource Center|Rutland Free Public Library|Town of Tewksbury|
Waltham Public Library|Gleason Public Library|Fall River Public Library|
Endocrine Society, Clark T. Sawin Memorial Library and Resource Center|Lakeville Public Library|
Town of Grafton|Eastham Historical Society|Town of Warren|Fenway High School|
Jamaica Plain Historical Society|Norwell Historical Society|Holyoke Public Library|
Storrs Public Library|Town of Leverett|Westborough Public Library|Ashby Free Public Library|
Haverhill Public Library|Boylston Public Library|English High School|Town of Sandisfield|
Tyngsborough Historical Commission|Gill Historical Commission|New York Public Library|
Town of Montague|Hopedale Jr. - Sr. High School|Watertown Free Public Library|Chicopee Public Library|
Lenox Historical Society|Town of Bedford
`.trim().split("|").map((name) => name.trim());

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

const DPLA_COUNTRY_BY_NAME = new Map([
  ...US_IN_MIXED.map((name) => [name.toLowerCase(), UNITED_STATES]),
  ...Object.entries(DPLA_ABROAD).flatMap(([country, names]) => names.map((name) => [name.toLowerCase(), country])),
]);

// "provider" is the collection DPLA got the record from; "dataProvider" is
// the institution that holds the item (sometimes missing).
function dplaCountry(provider, dataProvider) {
  const holder = String(dataProvider || "").trim().toLowerCase();
  if (holder.startsWith(TORONTO)) return ["Canada"];
  const known = DPLA_COUNTRY_BY_NAME.get(holder);
  if (known) return [known];
  const mixed = MIXED_PROVIDERS.includes(String(provider || "").trim().toLowerCase());
  return mixed ? [] : [UNITED_STATES];
}

module.exports = { UNITED_STATES, europeanaCountry, dplaCountry };
