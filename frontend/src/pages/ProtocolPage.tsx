import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { exchangeApi, type Protocol } from '../api/exchangeClient';
import { Button, Card, CardHead, EmptyState, InfoNote, PageHeader } from '../components/ui';
import { messageOf } from '../lib/actions';
import { cellText } from '../lib/protocol';
import { ApiError } from '../types';
import { useSeat } from './SeatShell';

/** Протокол решения: чтение, файл CSV и печать, через которую браузер сохраняет PDF. */
export default function ProtocolPage() {
  const { leave } = useSeat();
  const [params] = useSearchParams();
  const runId = Number(params.get('run'));
  const known = Number.isInteger(runId) && runId > 0;
  const [data, setData] = useState<Protocol | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const report = useCallback((reason: unknown): void => {
    if (reason instanceof ApiError && reason.status === 401) leave();
    else setError(messageOf(reason));
  }, [leave]);

  useEffect(() => {
    setData(null);
    setError(null);
    if (!known) return;
    let active = true;
    exchangeApi.getProtocol(runId)
      .then((next) => { if (active) setData(next); })
      .catch((reason: unknown) => { if (active) report(reason); });
    return () => { active = false; };
  }, [known, runId, report]);

  // Браузер предлагает имя PDF по заголовку страницы.
  useEffect(() => {
    if (!data) return;
    const previous = document.title;
    document.title = data.title;
    return () => { document.title = previous; };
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

  return (
    <div className="protocol">
      <PageHeader
        title={data?.title ?? 'Протокол решения'}
        description={data?.note}
        actions={
          <>
            <Link to={data ? `/exchange?process=${data.process_id}` : '/exchange'} className="text-link">К согласованию</Link>
            {data ? (
              <>
                <Button variant="secondary" onClick={() => window.print()}>Печать или PDF</Button>
                <Button onClick={() => void download()} disabled={saving}>{saving ? 'Готовим…' : 'Скачать CSV'}</Button>
              </>
            ) : null}
          </>
        }
      />
      {error ? <InfoNote tone="danger" title="Протокол недоступен">{error}</InfoNote> : null}
      {known ? null : (
        <EmptyState title="Расчёт не выбран" description="Откройте согласование и нажмите «Протокол» в карточке утверждения." />
      )}
      {data?.sections.map((section) => (
        <Card key={section.code}>
          <CardHead title={section.title} subtitle={section.note ?? undefined} />
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>{section.columns.map((name) => <th scope="col" key={name}>{name}</th>)}</tr>
              </thead>
              <tbody>
                {section.rows.map((row, index) => (
                  <tr key={index}>
                    {row.map((value, column) => column === 0
                      ? <th scope="row" key={column}>{cellText(value)}</th>
                      : <td key={column}>{cellText(value)}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ))}
    </div>
  );
}
