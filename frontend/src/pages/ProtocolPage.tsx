import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { exchangeApi, type Protocol } from '../api/exchangeClient';
import { Button, Card, CardHead, EmptyState, Icon, InfoNote, PageHeader } from '../components/ui';
import { messageOf } from '../lib/actions';
import { cellText } from '../lib/protocol';
import { ApiError } from '../types';
import { useSeat } from './SeatShell';
import '../insights.css';
import '../knowledge.css';

/** Протокол решения: чтение, файл CSV и печать, через которую браузер сохраняет PDF. */
export default function ProtocolPage() {
  const { leave } = useSeat();
  const [params] = useSearchParams();
  const runId = Number(params.get('run'));
  const known = Number.isInteger(runId) && runId > 0;
  const [chapter, setChapter] = useState('');
  const [data, setData] = useState<Protocol | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const report = useCallback(
    (reason: unknown): void => {
      if (reason instanceof ApiError && reason.status === 401) leave();
      else setError(messageOf(reason));
    },
    [leave],
  );

  useEffect(() => {
    setData(null);
    setChapter('');
    setError(null);
    if (!known) return;
    let active = true;
    exchangeApi
      .getProtocol(runId)
      .then((next) => {
        if (active) setData(next);
      })
      .catch((reason: unknown) => {
        if (active) report(reason);
      });
    return () => {
      active = false;
    };
  }, [known, runId, report]);

  // Браузер предлагает имя PDF по заголовку страницы.
  useEffect(() => {
    if (!data) return;
    const previous = document.title;
    document.title = data.title;
    return () => {
      document.title = previous;
    };
  }, [data]);

  async function download(): Promise<void> {
    if (!data) return;
    setSaving(true);
    setError(null);
    try {
      // Файл собирается заново: права могли измениться, пока страница была открыта.
      const url = URL.createObjectURL(await exchangeApi.downloadProtocol(runId));
      const link = document.createElement('a');
      link.href = url;
      link.download = data.file_name;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (reason) {
      setData(null);
      report(reason);
    } finally {
      setSaving(false);
    }
  }

  const active = data?.sections.find((s) => s.code === chapter) ?? data?.sections[0];
  return (
    <div className="protocol">
      <PageHeader
        title={data?.title ?? 'Протокол решения'}
        description={data?.note}
        actions={
          <>
            {data ? (
              <>
                <Button variant="secondary" onClick={() => window.print()}>
                  Печать или PDF
                </Button>
                <Button onClick={() => void download()} disabled={saving}>
                  {saving ? 'Готовим…' : 'Скачать CSV'}
                </Button>
              </>
            ) : null}
          </>
        }
      />
      {error ? (
        <InfoNote tone="danger" title="Протокол недоступен">
          {error}
        </InfoNote>
      ) : null}
      {known && !data && !error && <p role="status">Загружаем разделы протокола…</p>}
      {known ? null : (
        <EmptyState
          title="Расчёт не выбран"
          description="Откройте согласование и нажмите «Протокол» в карточке утверждения."
        />
      )}
      {data && active && (
        <div className="insights insights-body protocol-body">
          <nav className="insights-nav" aria-label="Содержание протокола">
            {data.sections.map((s) => (
              <button
                key={s.code}
                type="button"
                aria-pressed={s === active}
                onClick={() => setChapter(s.code)}
              >
                {s.title}
                {s === active && <Icon name="chevron" size={16} />}
              </button>
            ))}
          </nav>
          <select
            className="insights-mobile"
            aria-label="Раздел протокола"
            value={active.code}
            onChange={(e) => setChapter(e.target.value)}
          >
            {data.sections.map((s) => (
              <option key={s.code} value={s.code}>
                {s.title}
              </option>
            ))}
          </select>
          <div className="protocol-pages" key={active.code}>
            {data.sections.map((section) => (
              <Card key={section.code} className={section === active ? 'is-open' : 'print-section'}>
                <CardHead title={section.title} subtitle={section.note ?? undefined} />
                <div className={'table-scroll' + (section.code === 'summary' ? ' protocol-summary' : '')}>
                  <table className="data-table" aria-label={section.title}>
                    <thead>
                      <tr>
                        {section.columns.map((name) => (
                          <th scope="col" key={name}>
                            {name}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {section.rows.map((row, index) => (
                        <tr key={index}>
                          {row.map((value, column) =>
                            column === 0 ? (
                              <th scope="row" key={column}>
                                {cellText(value)}
                              </th>
                            ) : (
                              <td key={column} data-label={section.columns[column]}>
                                {cellText(value)}
                              </td>
                            ),
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
