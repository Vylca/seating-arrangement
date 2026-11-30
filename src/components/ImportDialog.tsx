import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../store/store';
import { importClasses } from '../store/actions';
import { FIELD_LABELS, buildClasses, detectDelimiter, guessMapping, parseCsv, type Delimiter, type FieldKey } from '../lib/csv';
import { Button, Modal, Segmented, Toggle } from './ui';

const FIELDS = Object.keys(FIELD_LABELS) as FieldKey[];

export function ImportDialog({ name, text }: { name: string; text: string }) {
  const close = () => useStore.setState({ importOpen: null });
  const existing = useStore((s) => s.project.classes);
  const [delimiter, setDelimiter] = useState<Delimiter>(() => detectDelimiter(text));
  const rows = useMemo(() => parseCsv(text, delimiter), [text, delimiter]);
  const [hasHeader, setHasHeader] = useState(true);
  const width = Math.max(0, ...rows.slice(0, 50).map((r) => r.length));
  const headers = useMemo(() => {
    const first = rows[0] ?? [];
    return Array.from({ length: width }, (_, i) => (hasHeader ? first[i] || `Column ${i + 1}` : `Column ${i + 1}`));
  }, [rows, width, hasHeader]);
  const [mapping, setMapping] = useState<FieldKey[]>(() => guessMapping(rows[0] ?? []));
  const firstDelimiter = useRef(delimiter);
  useEffect(() => {
    // Re-guess the columns when the separator changes.
    if (firstDelimiter.current !== delimiter) setMapping(guessMapping(rows[0] ?? []));
  }, [delimiter]); // eslint-disable-line react-hooks/exhaustive-deps
  const fullMapping = headers.map((_, i) => mapping[i] ?? 'ignore');
  const defaultName = name.replace(/\.[^.]+$/, '') || 'Imported class';
  const [className, setClassName] = useState(defaultName);
  const result = useMemo(() => buildClasses(rows, fullMapping, className.trim() || defaultName, hasHeader), [rows, fullMapping.join(','), className, hasHeader]); // eslint-disable-line react-hooks/exhaustive-deps
  const clashes = result.classes.filter((c) => existing.some((e) => e.name.trim().toLowerCase() === c.name.trim().toLowerCase()));
  const [strategy, setStrategy] = useState<'merge' | 'replace' | 'new'>('merge');
  const preview = (hasHeader ? rows.slice(1) : rows).slice(0, 3);
  const hasClassCol = fullMapping.includes('class');
  const hasName = fullMapping.some((f) => f === 'firstName' || f === 'lastName' || f === 'fullName');

  const setField = (i: number, f: FieldKey) => {
    setMapping((m) => {
      const next = headers.map((_, k) => m[k] ?? 'ignore');
      // A field can only be mapped once (except "ignore").
      if (f !== 'ignore') next.forEach((v, k) => v === f && (next[k] = 'ignore'));
      next[i] = f;
      return next;
    });
  };

  const doImport = () => {
    importClasses(result.classes, clashes.length ? strategy : 'new');
    const first = useStore.getState().project.classes.find((c) => c.name.toLowerCase() === result.classes[0]?.name.toLowerCase());
    useStore.setState({ importOpen: null, mode: 'classes', classId: first?.id ?? useStore.getState().classId });
    useStore
      .getState()
      .toast(
        `Imported ${result.studentCount} students in ${result.classes.length} ${result.classes.length === 1 ? 'class' : 'classes'}.`,
        'success',
      );
  };

  return (
    <Modal
      title={`Import ${name}`}
      onClose={close}
      width={820}
      footer={
        <>
          <span className="foot-summary">
            {hasName
              ? `${result.studentCount} students, ${result.classes.length} ${result.classes.length === 1 ? 'class' : 'classes'}, ${result.relationCount} relationships`
              : 'Choose which column holds the names.'}
          </span>
          <Button onClick={close}>Cancel</Button>
          <Button variant="primary" disabled={!result.studentCount} onClick={doImport}>
            Import {result.studentCount || ''} students
          </Button>
        </>
      }
    >
      <div className="import-options">
        <div className="form-row">
          <label className="field-label">Separator</label>
          <Segmented<Delimiter>
            size="sm"
            value={delimiter}
            onChange={setDelimiter}
            options={[
              { value: ',', label: 'Comma' },
              { value: ';', label: 'Semicolon' },
              { value: '\t', label: 'Tab' },
            ]}
          />
        </div>
        <Toggle checked={hasHeader} onChange={setHasHeader} label="First row has column names" />
        {!hasClassCol && (
          <div className="form-row">
            <label className="field-label" htmlFor="imp-class">
              Class name
            </label>
            <input id="imp-class" className="field" value={className} onChange={(e) => setClassName(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
          </div>
        )}
      </div>

      <div className="mapping-scroll">
        <table className="mapping">
          <thead>
            <tr>
              {headers.map((h, i) => (
                <th key={i}>
                  <span className="mapping-header" title={h}>
                    {h}
                  </span>
                  <select className={`field ${fullMapping[i] === 'ignore' ? 'is-muted' : ''}`} value={fullMapping[i]} onChange={(e) => setField(i, e.target.value as FieldKey)}>
                    {FIELDS.map((f) => (
                      <option key={f} value={f}>
                        {FIELD_LABELS[f]}
                      </option>
                    ))}
                  </select>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {preview.map((r, ri) => (
              <tr key={ri}>
                {headers.map((_, i) => (
                  <td key={i} className={fullMapping[i] === 'ignore' ? 'is-muted' : ''}>
                    {r[i] ?? ''}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="hint">
        Levels can be numbers (disruption 0–5, academic 1–5; scores out of 10, 20 or 100 are converted), letter grades, or words like low, medium and
        high. List several names in one cell separated by “|” or “;”.
      </p>

      {clashes.length > 0 && (
        <div className="form-row clash">
          <label className="field-label">
            {clashes.map((c) => c.name).join(', ')} already {clashes.length === 1 ? 'exists' : 'exist'}
          </label>
          <Segmented<'merge' | 'replace' | 'new'>
            size="sm"
            value={strategy}
            onChange={setStrategy}
            options={[
              { value: 'merge', label: 'Update and add students', title: 'Matching names are updated, new names are added' },
              { value: 'replace', label: 'Replace student list', title: 'Students not in the file are removed' },
              { value: 'new', label: 'Import as new class' },
            ]}
          />
        </div>
      )}

      {result.warnings.length > 0 && (
        <details className="warnings" open={result.warnings.length <= 4}>
          <summary>
            {result.warnings.length} {result.warnings.length === 1 ? 'thing needs' : 'things need'} checking
          </summary>
          <ul>
            {result.warnings.slice(0, 40).map((w, i) => (
              <li key={i}>{w}</li>
            ))}
            {result.warnings.length > 40 && <li>…and {result.warnings.length - 40} more.</li>}
          </ul>
        </details>
      )}
    </Modal>
  );
}
