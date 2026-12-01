const searchPages = 20, aislePages = 8, pageSize = 15;
const aisle = '204870009031';
const asin = (source, index) => 'B0' + source + String(index).padStart(7, '0');
const card = (id, price) => `<div data-asin="${id}" data-component-type="s-search-result"><h2><a href="/tez/dp/${id}">Fixture Rice ${id}</a></h2><span data-csa-c-price-to-pay="${price}" data-csa-c-strike-through-price="100"></span></div>`;

function search(page, refined) {
  if (page > searchPages) return '';
  const cards = Array.from({ length: pageSize }, (_, n) => card(asin('S', (page - 1) * pageSize + n), 20));
  if (page === searchPages && !refined) cards.push(card(asin('S', 999), 80));
  if (page === searchPages) return cards.join('') + '<span class="s-pagination-next s-pagination-disabled">Next</span>';
  return cards.join('') + (page % 3 === 0 ? '' : `<a href="?page=${page + 1}">Next</a>`);
}

function category(node, offset) {
  const hasProducts = node === aisle && offset < aislePages;
  const products = hasProducts ? Array.from({ length: pageSize }, (_, n) => ({
    asin: asin('C', offset * pageSize + n), title: 'Fixture Atta ' + n,
    buyingPrice: { amount: 15 }, listPrice: { amount: 100 }
  })) : [];
  if (node === aisle && offset === 0) products.push({ asin: asin('S', 0), title: 'Fixture Rice', buyingPrice: { amount: 20 }, listPrice: { amount: 100 } });
  return { data: { widgets: [{ data: { products } }], metadata: { hasMoreWidgets: hasProducts && offset + 1 < aislePages, nextOffset: offset + 1 } } };
}

module.exports = { search, category, searchPages, aislePages, pageSize, aisle, asin };
