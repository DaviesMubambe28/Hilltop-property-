import { reportDataFailure } from './data-errors';

export interface LookupResponse<T> {
  data: T[] | null;
  error: unknown;
  status?: number;
}

interface LookupStatus {
  textContent: string | null;
}

interface LookupRetryButton {
  hidden: boolean;
  disabled: boolean;
  addEventListener(type: 'click', listener: () => void): void;
}

interface LookupTaskOptions<T> {
  operation: string;
  label: string;
  status: LookupStatus;
  retry: LookupRetryButton;
  load: () => PromiseLike<LookupResponse<T>>;
  render: (rows: T[]) => void;
  isCurrent?: () => boolean;
}

function errorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error &&
      typeof error.code === 'string') return error.code;
  return 'unknown';
}

export function createLookupTask<T>(options: LookupTaskOptions<T>) {
  let inFlight: Promise<boolean> | null = null;
  let hasRows = false;
  const isCurrent = options.isCurrent ?? (() => true);

  const run = (): Promise<boolean> => {
    if (inFlight) return inFlight;
    if (!isCurrent()) return Promise.resolve(false);

    options.retry.disabled = true;
    options.retry.hidden = true;
    options.status.textContent = `Loading ${options.label.toLowerCase()}…`;

    const request = (async () => {
      let result: LookupResponse<T>;
      try {
        result = await options.load();
      } catch (error) {
        if (!isCurrent()) return false;
        const code = typeof error === 'object' && error !== null && 'code' in error &&
          typeof error.code === 'string' ? error.code : 'network_error';
        reportDataFailure(options.operation, { error: { code } });
        options.status.textContent = `Could not load ${options.label.toLowerCase()}. Retry.`;
        options.retry.hidden = false;
        return hasRows;
      }

      if (!isCurrent()) return false;
      if (result.error) {
        reportDataFailure(options.operation, {
          status: result.status,
          error: { code: errorCode(result.error) },
        });
        options.status.textContent = `Could not load ${options.label.toLowerCase()}. Retry.`;
        options.retry.hidden = false;
        return hasRows;
      }
      if (!Array.isArray(result.data)) {
        reportDataFailure(options.operation, { status: result.status, error: { code: 'invalid_response' } });
        options.status.textContent = `Could not load ${options.label.toLowerCase()}. Retry.`;
        options.retry.hidden = false;
        return hasRows;
      }

      options.render(result.data);
      hasRows = result.data.length > 0;
      if (hasRows) {
        options.status.textContent = `${options.label} ready.`;
        options.retry.hidden = true;
      } else {
        options.status.textContent = `No ${options.label.toLowerCase()} are configured. Retry or contact an administrator.`;
        options.retry.hidden = false;
      }
      return hasRows;
    })().finally(() => {
      if (inFlight === request) inFlight = null;
      if (isCurrent()) options.retry.disabled = false;
    });

    inFlight = request;
    return request;
  };

  options.retry.addEventListener('click', () => {
    void run().catch(() => {
      if (!isCurrent()) return;
      options.status.textContent = `Could not display ${options.label.toLowerCase()}. Refresh the workspace.`;
      options.retry.hidden = false;
    });
  });

  return { run, hasRows: () => hasRows };
}

const lookupSelects = new WeakSet<HTMLSelectElement>();

export function retainLookupValue(select: HTMLSelectElement, value: string, label: string): void {
  if (!value) {
    select.value = '';
    return;
  }
  const existing = Array.from(select.options).some(option => option.value === value);
  if (!existing) {
    const saved = new Option(`${label} (availability not verified)`, value);
    saved.dataset.preservedLookup = 'true';
    select.add(saved);
    select.setCustomValidity('Retry the lookup or choose an available option before saving.');
  }
  select.value = value;
  if (!lookupSelects.has(select)) {
    select.addEventListener('change', () => {
      if (select.selectedOptions[0]?.disabled) return;
      select.setCustomValidity('');
    });
    lookupSelects.add(select);
  }
}

export function renderLookupSelect<T extends { id: string }>(
  select: HTMLSelectElement,
  rows: T[],
  placeholder: string,
  label: (row: T) => string,
): boolean {
  const previous = select.value;
  select.replaceChildren(new Option(placeholder, ''));
  rows.forEach(row => select.add(new Option(label(row), row.id)));
  const retained = !previous || rows.some(row => row.id === previous);
  if (previous && retained) select.value = previous;
  if (previous && !retained) {
    const unavailable = new Option('Saved selection unavailable. Choose another option.', previous);
    unavailable.disabled = true;
    unavailable.selected = true;
    select.add(unavailable);
  }
  select.disabled = rows.length === 0;
  if (!lookupSelects.has(select)) {
    select.addEventListener('change', () => {
      if (select.selectedOptions[0]?.disabled) return;
      select.setCustomValidity('');
    });
    lookupSelects.add(select);
  }
  select.setCustomValidity(retained ? '' : 'Saved selection is unavailable. Choose an available option.');
  return rows.length > 0 && retained;
}

export function renderAmenityChoices(
  target: HTMLElement,
  rows: Array<{ id: string; name: string }>,
  selectedIds: string[],
): string[] {
  const selected = new Set([
    ...selectedIds,
    ...Array.from(target.querySelectorAll<HTMLInputElement>('input[name="amenity"]:checked'))
      .map(input => input.value),
  ]);
  const availableIds = new Set(rows.map(row => row.id));
  target.replaceChildren();

  for (const row of rows) {
    const label = document.createElement('label');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.name = 'amenity';
    checkbox.value = row.id;
    checkbox.checked = selected.has(row.id);
    label.append(checkbox, document.createTextNode(` ${row.name}`));
    target.append(label);
  }

  const unavailable = [...selected].filter(id => !availableIds.has(id));
  for (const id of unavailable) {
    const label = document.createElement('label');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.name = 'amenity';
    checkbox.value = id;
    checkbox.checked = true;
    checkbox.setCustomValidity('This saved amenity is unavailable. Retry the lookup or remove it.');
    checkbox.addEventListener('change', () => {
      if (!checkbox.checked) checkbox.setCustomValidity('');
    });
    label.append(checkbox, document.createTextNode(' Previously selected amenity unavailable'));
    target.append(label);
  }
  return unavailable;
}

export function clearLookupValidity(select: HTMLSelectElement): void {
  select.setCustomValidity('');
}
