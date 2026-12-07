import { explicitPriceCurrency, freshExchangeRate, formatDisplayedPrice, type DisplayCurrency } from './currency-presentation';
import { siteConfig } from './site-config';

export function installCurrencyDisplay(): void {
  document.querySelector('#currency-toggle')?.closest('label')?.remove();
  const control = document.querySelector<HTMLSelectElement>('#display-currency-toggle');
  const wrapper = control?.closest<HTMLElement>('[data-currency-control]');
  const rate = freshExchangeRate(siteConfig.currency);
  if (!control || !wrapper || !rate) {
    if (wrapper) wrapper.hidden = true;
    return;
  }

  let selected: DisplayCurrency = 'ZMW';
  try {
    selected = localStorage.getItem('hilltop-display-currency') === 'USD' ? 'USD' : 'ZMW';
  } catch {
    selected = 'ZMW';
  }
  control.value = selected;

  const update = () => {
    const requested: DisplayCurrency = control.value === 'USD' ? 'USD' : 'ZMW';
    const currency: DisplayCurrency = requested === 'USD' && freshExchangeRate(siteConfig.currency) ? 'USD' : 'ZMW';
    control.value = currency;
    try {
      localStorage.setItem('hilltop-display-currency', currency);
    } catch {
      // The selected currency still applies to this page.
    }
    document.querySelectorAll<HTMLElement>('[data-price-display]').forEach(element => {
      const amount = Number(element.dataset.priceAmount);
      if (!Number.isFinite(amount)) return;
      const displayed = formatDisplayedPrice(
        amount,
        element.dataset.priceCurrency || 'ZMW',
        element.dataset.pricePeriod || null,
        currency,
        freshExchangeRate(siteConfig.currency),
      );
      const value = element.querySelector<HTMLElement>('[data-price-value]');
      const note = element.querySelector<HTMLElement>('[data-price-note]');
      if (value) value.textContent = explicitPriceCurrency(displayed.label);
      if (note) {
        note.textContent = displayed.note;
        note.hidden = !displayed.note;
      }
    });
  };
  control.addEventListener('change', update);
  wrapper.hidden = false;
  update();
}
