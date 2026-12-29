-- Справочные материалы к конкретной редакции. Текст нормы, полномочия и сроки не меняются.
CREATE TABLE norm_comparisons (
    code text NOT NULL,
    version integer NOT NULL,
    refs jsonb NOT NULL CHECK (jsonb_typeof(refs) = 'array' AND jsonb_array_length(refs) > 0),
    scope text NOT NULL,
    PRIMARY KEY (code, version),
    FOREIGN KEY (code, version) REFERENCES norms (code, version)
);

INSERT INTO norm_comparisons (code, version, refs, scope) VALUES
('NG-UNIQ-01', 1,
 '[{"title":"Приказ Росстата № 332, форма 1-ДОД, раздел 3, п. 8 (отчёт за 2025 год)",
    "url":"https://www.consultant.ru/document/cons_doc_LAW_483109/9c427d8a0a723f17ba58dddf5f8385cc8bdff281/"},
   {"title":"Приказ Росстата № 415, форма 1-ДОД, раздел 3, п. 12 (с 01.01.2027, отчёт за 2026 год)",
    "url":"https://www.consultant.ru/document/cons_doc_LAW_540717/e09bbdbf98b1235f5f41c69c518caa0aa72d8bb4/"}]',
 'В статистике одного направления внутри организации ученика учитывают один раз. В Нордгарде при совпадении групп Минтруд запрещает совместный выбор C и D. Это местное условие финансирования.'),
('NG-CAP-01', 1,
 '[{"title":"273-ФЗ об образовании, ст. 15, ч. 1–2","url":"https://www.consultant.ru/document/cons_doc_LAW_140174/499cc91fbe852d6839d4de3b173bb4953a33419c/"}]',
 'При сетевом обучении стороны закрепляют объём ресурсов в договоре. В Нордгарде ведомство дополнительно проверяет, хватит ли подтверждённых мест и оборудования для запуска проекта.'),
('NG-SUPPLY-01', 1,
 '[{"title":"44-ФЗ о контрактной системе, ст. 94, ч. 2","url":"https://www.consultant.ru/document/cons_doc_LAW_144624/17c58c1903f7b6212924ba9ce701489655e9a8e0/"}]',
 'Поставщик сообщает о ходе исполнения и возникших затруднениях. Порог споров для запроса о сроках устанавливает Нордгард. Сам запрос не влечёт штрафа.'),
('NG-ACCEPT-01', 1,
 '[{"title":"44-ФЗ о контрактной системе, ст. 94, ч. 7","url":"https://www.consultant.ru/document/cons_doc_LAW_144624/17c58c1903f7b6212924ba9ce701489655e9a8e0/"}]',
 'Заказчик оформляет приёмку или мотивированный отказ. В Нордгарде подписанный акт даёт основание учесть внедрение в показателе Миннауки.'),
('NG-RESERVE-01', 1,
 '[{"title":"Бюджетный кодекс РФ, ст. 81, пп. 1, 3–5","url":"https://www.consultant.ru/document/cons_doc_LAW_19702/55d68b8b11dce341557f8bc5b72a4a20c5c8e00c/"}]',
 'Резервные фонды покрывают непредвиденные расходы. Размер по истории потерь и порядок действий при нехватке данных определяет учебная модель.'),
('NG-RATE-01', 1,
 '[{"title":"Гражданский кодекс РФ, ст. 809, пп. 1–2","url":"https://www.consultant.ru/document/cons_doc_LAW_9027/7b06de7880faf3a98680ca4393ff88109c1cd062/"}]',
 'Договор займа может устанавливать переменную ставку. Даты её пересмотра задаёт договор Нордгарда. Изменение ставки само по себе не меняет прогноз налога на прибыль.'),
('NG-FUND-01', 1,
 '[{"title":"Бюджетный кодекс РФ, ст. 96.11, п. 2","url":"https://www.consultant.ru/document/cons_doc_LAW_19702/c2fa38ce04d04504285b486e01f7c0bcc9a56d5b/"}]',
 'Российский ориентир касается сохранности средств и стабильности долгосрочного дохода. Ограничение перевода половиной ожидаемого дохода в Нордгарде опирается на пример Сингапура.');

CREATE TRIGGER norm_comparisons_history BEFORE UPDATE OR DELETE ON norm_comparisons
    FOR EACH ROW EXECUTE FUNCTION forbid_history_change();
