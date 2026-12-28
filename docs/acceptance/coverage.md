# Карта проверок по двум заданиям

В [исходном реестре](tests_86.csv) 86 условий. Разработчику № 1 назначены 63, разработчику № 2 — 23. Номера в таблице соответствуют колонке «Ведущий разработчик». Ссылки открывают код, который проверяет конкретное свойство. У одного условия могут быть несколько тестов, а один параметризованный тест может охватывать несколько строк. Это карта покрытия. Фактический результат прогона и независимая приёмка учитываются отдельно.

## Как повторить

Из `backend` с установленными зависимостями выполни `python -m pytest -q -rs`. Для серверных тестов нужен доступ к PostgreSQL с правом создавать временные базы. [Фикстура](../../backend/tests/conftest.py) поднимает отдельную базу. При недоступной БД часть проверок пропускается, причины видны благодаря `-rs`. Отдельный случай можно запустить командой `python -m pytest -q tests/test_portfolio.py::test_report_cases[T03]`.

Браузерные проверки создают учебные планы. Укажи `E2E_URL` и `DEMO_PASSWORD` для отдельного запущенного стенда и выполни `pnpm e2e` из `frontend`. Замер M44 выполняется [отдельной командой](m44.md).

## Два комплекта работ

| Задание | Что показать | Основные доказательства |
|---|---|---|
| A1 | Общий формат сообщений и решений | [Контракт](../contracts/v1.md), [проверки Python](../../backend/tests/test_exchange_contract.py), [проверки клиента](../../frontend/src/api/exchangeContract.test.ts) |
| A2 | Пересмотр решения ведомством при получении нового факта | M04–M08, M20–M22, M31–M34, M41 |
| A3 | Сверка записей, разрешений, источников, доходов и рисков | R01–R06, A11–A12, M09–M13, M24–M25, M43 |
| A4 | Совместный выбор бюджета и графика | S0–S3, A01–A12, B01–B04, T01–T08, M14–M19, M39–M40, [отдельный многолетний пример](../model-examples.md) |
| A5 | Роспись, прогноз, факт, сравнение версий и пороги | M27–M30, [сравнение и чувствительность](../../backend/tests/test_comparison.py), [проверки через API](../../backend/tests/test_versions.py) |
| B1 | Клиент, серверный режим, одновременные сеансы и ссылка на процесс | [Запуск](../../README.md), [два кабинета в браузере](../../frontend/e2e/parallel.e2e.ts), M44 |
| B2 | Доступ, версии, история и миграции | L01–L08, M01–M02, M09, M25, M31, M38, M42 |
| B3 | Обмен, транзакции и восстановление обработки | M04–M06, M35–M37 |
| B4 | Работа с планом и объяснение решений | [Карта и журнал](../../frontend/e2e/network.e2e.ts), [версия после возврата](../../frontend/e2e/revision.e2e.ts), [условия конкурса](../../frontend/e2e/competition.e2e.ts), [следующий год](../../frontend/e2e/carryover.e2e.ts), M23, M26–M30, M43 |
| B5 | Браузерный сценарий, протокол и воспроизводимость | [Демонстрация](../../frontend/e2e/defence.e2e.ts), [выгрузка](../../backend/tests/test_protocol.py), M38, M42, M44 |

Вектор A–D в тестах соответствует четырём заявкам А–Г в документах. Коды A01 и B01 в реестре относятся к числовым опытам. Обозначения A1 и B1 выше — к заданиям разработчиков.

## Первое ТЗ и профиль legacy_v1

| Код | № | Что проверяется и границы опыта | Тесты |
|---|---|---|---|
| L01 | 2 | Четыре предела 150, 148, 129 и 109. Базовый выбор A с эффектом +8. | [`test_budget_copy_and_switch_b`](../../backend/tests/test_api.py#L88)<br>[`test_budget_four_scenarios`](../../backend/tests/test_adapters.py#L41)<br>[`test_each_scenario_uses_its_own_income_and_interest_even_in_reverse_order`](../../backend/tests/test_legacy_terms.py#L21)<br>[`test_discounted_effect_also_shown_for_an_infeasible_pair`](../../backend/tests/test_legacy_terms.py#L35) |
| L02 | 2 | Изменение B в S4 даёт B и +10. Проверяется история запусков. | [`test_budget_copy_and_switch_b`](../../backend/tests/test_api.py#L88) |
| L03 | 2 | При минимуме 103 допустимого набора нет. | [`test_minimum_103_and_hours_5`](../../backend/tests/test_api.py#L124) |
| L04 | 2 | При пяти часах A недоступна, выбран B. | [`test_minimum_103_and_hours_5`](../../backend/tests/test_api.py#L124)<br>[`test_legacy_scenario_terms_survive_save_calculation_and_copy`](../../backend/tests/test_api.py#L263)<br>[`test_hours_used_and_reserved_are_both_counted`](../../backend/tests/test_legacy_terms.py#L45) |
| L05 | 2 | Работы 30 + 30. Накопленные платежи 30, 90 и 190. | [`test_cash_ok_and_gap`](../../backend/tests/test_api.py#L141)<br>[`test_different_windows_do_not_allow_earlier_or_later_payments`](../../backend/tests/test_legacy_cash.py#L26) |
| L06 | 2 | Снижение июньской кассы до 55 даёт разрыв 5 к 30 июня. | [`test_cash_ok_and_gap`](../../backend/tests/test_api.py#L141) |
| L07 | 2 | Пустой прогноз A в S4 отклонён с путём поля, сохранённый план не меняется. | [`test_missing_value_and_404`](../../backend/tests/test_api.py#L162) |
| L08 | 2 | Прогноз 102, факт 99, отклонение −3. Автотест перечитывает данные через API. Отдельно проверяется миграция. Перезапуск приложения с тем же фактом проверяют на стенде. | [`test_fact_forecast_and_deviation`](../../backend/tests/test_api.py#L181)<br>[`test_m38_old_database_keeps_its_data`](../../backend/tests/test_api_v2.py#L866)<br>[`test_fact_reads_the_saved_scenario_and_indicator`](../../backend/tests/test_legacy_forecast.py#L10) |

## Регрессии по legacy_cases.json

| Код | № | Что проверяется и границы опыта | Тесты |
|---|---|---|---|
| R01 | 1 | Пустой набор при недостаточной базе нарушает минимальный уровень услуги. | [`test_empty_portfolio_reports_service_shortage`](../../backend/tests/test_regressions.py#L53) |
| R02 | 1 | Дата 29 июня вместо 30 отклонена. Платёж не выпадает из календаря. | [`test_payment_outside_calendar_is_rejected`](../../backend/tests/test_regressions.py#L62) |
| R03 | 1 | Короткий график не покрывает полную сумму договора. | [`test_schedule_must_cover_whole_obligation`](../../backend/tests/test_regressions.py#L71) |
| R04 | 1 | Отрицательная доля недопустима даже при общей сумме 100 %. | [`test_negative_share_is_rejected_on_save`](../../backend/tests/test_regressions.py#L90) |
| R05 | 1 | По заявке без источника требуется уточнение. | [`test_missing_funding_source_is_requested`](../../backend/tests/test_regressions.py#L100) |
| R06 | 1 | Случай split проверяет A и +30. Отдельный опыт подтверждает сумму максимумов, когда цены двух заявок максимальны в разных сценариях. | [`test_acceptance_case`](../../backend/tests/test_regressions.py#L49)<br>[`test_second_year_can_change_the_winner_without_modifying_input`](../../backend/tests/test_horizon.py#L26) |

## Четыре накопительных сценария отчёта

| Код | № | Что проверяется и границы опыта | Тесты |
|---|---|---|---|
| S0 | 1 | Стартовый предел 10 000, обязательства 9 800, резерв 50, на проекты 150. | [`test_limits_follow_from_the_balance`](../../backend/tests/test_alpha.py#L93) |
| S1 | 1 | Ставка 10 % с января. При прежней налоговой базе обязательства растут до 9 802, на проекты остаётся 148. | [`test_limits_follow_from_the_balance`](../../backend/tests/test_alpha.py#L93)<br>[`test_m19_january_rate_changes_interest_but_not_taxes`](../../backend/tests/test_rate.py#L86) |
| S2 | 1 | При прибыли 900 предел 9 981, на проекты 129. | [`test_limits_follow_from_the_balance`](../../backend/tests/test_alpha.py#L93)<br>[`test_m24_higher_profit_is_counted_once`](../../backend/tests/test_income_import.py#L43) |
| S3 | 1 | Без перевода фонда предел 9 961, на проекты 109. | [`test_limits_follow_from_the_balance`](../../backend/tests/test_alpha.py#L93) |

## Бюджет, обязательства и касса

| Код | № | Что проверяется и границы опыта | Тесты |
|---|---|---|---|
| A01 | 1 | Работы 30 и 30. Расходы периодов 30, 60 и 100. | [`test_a01_schedule_from_table_4`](../../backend/tests/test_cash.py#L27)<br>[`test_tables_4_and_5_hold_together`](../../backend/tests/test_cash.py#L142) |
| A02 | 1 | При кассе 55 не хватает 5. Казначейство указывает срок, обязательство сохранено. | [`test_a02_first_gap_keeps_the_obligation`](../../backend/tests/test_cash.py#L36)<br>[`test_a02_gap_comes_from_the_treasury`](../../backend/tests/test_api_v2.py#L690) |
| A03 | 1 | Июньская касса 60 допускает оплату всех работ в декабре. | [`test_a03_border_moves_all_works_to_december`](../../backend/tests/test_cash.py#L42) |
| A04 | 1 | Июльское изменение без пересмотра купона оставляет проценты 10 и предел 150. | [`test_a04_loan_waits_for_its_fixing_date`](../../backend/tests/test_rate.py#L73) |
| A05 | 1 | Пересмотр в июле даёт 5 + 6 процентов в денежном выражении. Предел 149. | [`test_a05_second_fixing_date_catches_the_rise`](../../backend/tests/test_rate.py#L79)<br>[`test_a04_a05_through_api`](../../backend/tests/test_api_v2.py#L726) |
| A06 | 1 | При покрытии 80 % берётся четвёртое наблюдение 40. Резерв 50 с учётом старых 10. | [`test_a06_reserve_from_loss_history`](../../backend/tests/test_alpha.py#L23) |
| A07 | 1 | Резерв, требования, касса и разрешение дают выплату 15 и непокрытые 10. Через API проверены роли. | [`test_a07_new_claim_is_limited_by_three_conditions`](../../backend/tests/test_alpha.py#L42)<br>[`test_a07_whole_way`](../../backend/tests/test_aid.py#L47) |
| A08 | 1 | Мощность 845 при потребности 850 останавливает отбор. | [`test_a08_missing_hours_stop_the_choice`](../../backend/tests/test_alpha.py#L161) |
| A09 | 1 | В S0 резерв 210 даёт дефицит 10 и блокирует утверждение. | [`test_a09_reserve_above_the_balance`](../../backend/tests/test_alpha.py#L171) |
| A10 | 1 | При дефиците капитала остаются уже переведённые 8. Будущий перевод равен нулю. | [`test_a10_deficit_stops_only_future_transfers`](../../backend/tests/test_alpha.py#L118) |
| A11 | 1 | Неполная сумма долей 95 % отклонена при вводе графика. | [`test_a11_shares_must_give_the_whole_sum`](../../backend/tests/test_cash.py#L233) |
| A12 | 1 | Повтор кода договора отклонён до суммирования. | [`test_a12_repeated_code_goes_back_for_reconciliation`](../../backend/tests/test_cash.py#L239)<br>[`test_repeated_obligation_code_returns_422_and_keeps_plan`](../../backend/tests/test_api.py#L243) |

## Денежный эффект и выпуск услуг

| Код | № | Что проверяется и границы опыта | Тесты |
|---|---|---|---|
| B01 | 1 | Реальная ставка 4 %, приведённый поток 12,5, чистый результат 2,5. Аванс учитывается сразу. | [`test_b01_immediate_payment_is_not_discounted`](../../backend/tests/test_search.py#L20)<br>[`test_immediate_payment_cannot_be_deferred_to_end_of_year`](../../backend/tests/test_horizon.py#L75) |
| B02 | 1 | Без смет нет победителя. Общий предел 109, гарантированный остаток S0 равен 41. | [`test_b02_without_estimates_there_is_no_winner`](../../backend/tests/test_search.py#L28) |
| B03 | 1 | Приросты 4 и 6, совместный вклад 6. Общий результат ограничен 95. | [`test_b03_b04_output_and_joint_contribution`](../../backend/tests/test_search.py#L40)<br>[`test_b03_b04_inside_the_choice`](../../backend/tests/test_search.py#L148) |
| B04 | 1 | Без первого участника совместного вклада нет. Выпуск 86. | [`test_b03_b04_inside_the_choice`](../../backend/tests/test_search.py#L148) |

## Две заявки отчётного профиля

| Код | № | Что проверяется и границы опыта | Тесты |
|---|---|---|---|
| T01 | 1 | Параметр T01. Выбран A с +10. Остаток S3 равен 41,8. | [`test_report_cases`](../../backend/tests/test_portfolio.py#L127)<br>[`test_report_balances_cash_and_hours`](../../backend/tests/test_portfolio.py#L168) |
| T02 | 1 | Параметр T02. При точном равенстве +10 проект B закрывает 80 % разрыва против 60 % у A. | [`test_report_cases`](../../backend/tests/test_portfolio.py#L127)<br>[`test_report_balances_cash_and_hours`](../../backend/tests/test_portfolio.py#L168) |
| T03 | 1 | Прирост 24,399896 даёт B только 9,9999. Побеждает A. | [`test_t03_near_tie_is_not_a_tie`](../../backend/tests/test_portfolio.py#L132)<br>[`test_report_cases`](../../backend/tests/test_portfolio.py#L127) |
| T04 | 1 | Параметр T04. При 70 часах A не хватает 10. Выбран B. | [`test_report_cases`](../../backend/tests/test_portfolio.py#L127)<br>[`test_report_balances_cash_and_hours`](../../backend/tests/test_portfolio.py#L168) |
| T05 | 1 | При 59 часах не проходит даже B, дефицит 1. | [`test_t05_no_feasible_plan`](../../backend/tests/test_portfolio.py#L136) |
| T06 | 1 | Параметр T06. При июньском пределе 30 у B платёж 28,35. Для A не хватает 3,60. | [`test_report_cases`](../../backend/tests/test_portfolio.py#L127)<br>[`test_report_balances_cash_and_hours`](../../backend/tests/test_portfolio.py#L168) |
| T07 | 1 | Параметр T07. При пределе 67,20 проходит A с нулевым остатком S3. | [`test_report_cases`](../../backend/tests/test_portfolio.py#L127)<br>[`test_report_balances_cash_and_hours`](../../backend/tests/test_portfolio.py#L168) |
| T08 | 1 | Параметр T08. При 67,19 для A не хватает 0,01. Остаток после B составляет 10,49. | [`test_report_cases`](../../backend/tests/test_portfolio.py#L127)<br>[`test_report_balances_cash_and_hours`](../../backend/tests/test_portfolio.py#L168) |

## Показатели и обмен

| Код | № | Что проверяется и границы опыта | Тесты |
|---|---|---|---|
| M01 | 2 | От цели наблюдения видны программа, B, показатель, владелец, территория, единица и срок. В 80 паспортах сверяются четыре исходных норматива и 76 учебных примеров. | [`test_m01_goal_leads_to_owner_and_project`](../../backend/tests/test_knowledge.py#L132)<br>[`test_catalog_is_the_agreed_file`](../../backend/tests/test_catalog.py#L24)<br>[`test_examples_match_the_catalog_and_keep_the_four_original_indicators`](../../backend/tests/test_reference_data.py#L12) |
| M02 | 2 | Сводка месяца, квартала и года с учётом метода показателя. Отдельно проверяются уникальные люди, доли и остатки. | [`test_m02_month_quarter_year`](../../backend/tests/test_catalog.py#L94)<br>[`test_quarter_follows_the_passport`](../../backend/tests/test_catalog.py#L54)<br>[`test_related_examples_agree`](../../backend/tests/test_reference_data.py#L27)<br>[`test_examples_are_not_observations_and_owner_edits_take_priority`](../../backend/tests/test_reference_data.py#L54) |
| M03 | 1 | Прогноз 9 600 означает 96 % цели и 80 % закрытого разрыва. Единица в 100 пациентов переводится один раз. | [`test_m03_progress_to_the_goal`](../../backend/tests/test_rate.py#L138)<br>[`test_unit_is_converted_once`](../../backend/tests/test_next_year.py#L46) |
| M04 | 1 | Дефицит 1 000, запрос Миннауки и предварительный A с +10. Переход к утверждению закрыт. | [`test_m04_health_finds_deficit_and_asks_by_itself`](../../backend/tests/test_agents.py#L127)<br>[`test_m04_m06_without_admission_of_b`](../../backend/tests/test_portfolio.py#L68) |
| M05 | 1 | Гарантия 9 000 допускает B. Второй расчёт даёт B + D и +17,50. Первый доступен отдельно. | [`test_m05_confirmation_changes_choice_and_keeps_first_run`](../../backend/tests/test_agents.py#L142)<br>[`test_two_agencies_change_the_choice`](../../backend/tests/test_api_v2.py#L91) |
| M06 | 1 | При 8 999 не хватает одного пациента. После ответа остаётся A. | [`test_m06_one_patient_short_excludes_b`](../../backend/tests/test_agents.py#L168)<br>[`test_one_patient_short`](../../backend/tests/test_api_v2.py#L117) |
| M07 | 1 | Пересечение группы из 120 человек запрещает совместный набор C + D, отдельно заявки рассматриваются. | [`test_m07_shared_group_forbids_only_joint_choice`](../../backend/tests/test_agents.py#L240)<br>[`test_unchecked_group_waits_for_labour`](../../backend/tests/test_agents.py#L265) |
| M08 | 1 | После приёмки число внедрений меняется с 4 на 5. Проверяется ожидаемая экономия 40, прогноз 9 600 и гарантия 9 000 различаются. | [`test_m08_fifth_installation_counts_only_after_acceptance`](../../backend/tests/test_agents.py#L339)<br>[`test_m08_expected_values_follow_from_probability`](../../backend/tests/test_agents.py#L354) |

## Доступ, источники и риск

| Код | № | Что проверяется и границы опыта | Тесты |
|---|---|---|---|
| M09 | 2 | Запрещённое значение блокируется до доставки. Проверены сообщение с вложенным полем, хранилище, ответы и экспорт JSON и CSV. | [`test_m09_forbidden_value_never_leaves_sender`](../../backend/tests/test_agents.py#L493)<br>[`test_forbidden_field_is_refused_and_not_stored`](../../backend/tests/test_api_v2.py#L206)<br>[`test_m09_forbidden_field_is_not_exported`](../../backend/tests/test_protocol.py#L146)<br>[`test_m09_request_only_the_permitted_aggregate_after_refusal`](../../backend/tests/test_agents.py#L516)<br>[`test_m09_grant_expires_while_queued`](../../backend/tests/test_agents.py#L670) |
| M10 | 1 | Запрет источника D даёт B + C и +15. При пропуске разрешения нужен ответ Казначейства. | [`test_m10_source_not_in_the_list`](../../backend/tests/test_agents.py#L276)<br>[`test_m10_missing_list_is_not_a_permission`](../../backend/tests/test_agents.py#L285)<br>[`test_m10_source_forbidden_or_unknown`](../../backend/tests/test_portfolio.py#L81) |
| M11 | 1 | Риски проверяются у шести основных ведомств. Вероятность 25 % и класс 3 дают 6 и эскалацию. | [`test_m11_score_and_escalation`](../../backend/tests/test_api_v2.py#L512)<br>[`test_risk_matrix_borders`](../../backend/tests/test_api_v2.py#L526) |
| M12 | 1 | Сценарии ущерба 10 и 35 ведут к запросу решения. Без истории потерь расчёт ждёт утверждённой суммы. После ввода 35 и основания новая версия проходит проверку. Резерв конкретному риску назначают вручную. | [`test_m12_unknown_probability_is_not_zero`](../../backend/tests/test_api_v2.py#L533)<br>[`test_m12_without_history_only_an_approved_amount_counts`](../../backend/tests/test_alpha.py#L180)<br>[`test_m12_reserve_waits_for_approval`](../../backend/tests/test_api_v2.py#L649) |
| M13 | 2 | Без разрешения на сводку B остаётся без допуска, закрытые факты остаются у владельца. | [`test_m13_closed_exchange_leaves_b_unconfirmed`](../../backend/tests/test_agents.py#L536)<br>[`test_private_facts_stay_with_owner`](../../backend/tests/test_agents.py#L505) |

## Выбор портфеля

| Код | № | Что проверяется и границы опыта | Тесты |
|---|---|---|---|
| M14 | 1 | При 144 часах для B + D не хватает 1 часа. B + C оставляет 14 часов. | [`test_m14_one_hour_short`](../../backend/tests/test_portfolio.py#L89) |
| M15 | 1 | 16 наборов, допустимы A, B, B + C, B + D. Для победителя сверены 102,90 млн, 51,45 к июню, 145 часов и +17,50 в S3. | [`test_m15_sixteen_portfolios`](../../backend/tests/test_portfolio.py#L44)<br>[`test_every_rejected_portfolio_has_a_reason`](../../backend/tests/test_portfolio.py#L59) |
| M16 | 1 | Веса 0,7 и 0,3 и их перестановка меняют победителя при точном равенстве. Дополнительно проверены утверждение версии и худший сценарий услуг. См. также T02–T03. | [`test_m16_tie_uses_approved_goal_weights`](../../backend/tests/test_portfolio.py#L145)<br>[`test_m16_approved_version_changes_the_tie_but_not_the_first_calculation`](../../backend/tests/test_goal_weights.py#L51)<br>[`test_m16_tie_uses_worst_forecast_instead_of_best_or_average`](../../backend/tests/test_horizon.py#L100) |
| M17 | 1 | Предел 109,20 допускает A + C с эффектом 280/13. При 109 не хватает 0,20. | [`test_m17_limit_109_20_admits_a_and_c`](../../backend/tests/test_portfolio.py#L97)<br>[`test_m15_sixteen_portfolios`](../../backend/tests/test_portfolio.py#L44) |
| M18 | 1 | Кредит дорожает с 8 до 16 %, смета D растёт до 49,40. B + C заменяет B + D, прогноз занятости падает с 252 до 240. | [`test_m18_contractor_credit_changes_the_winner`](../../backend/tests/test_rate.py#L121)<br>[`test_defence_scenario_jobs_fall_from_252_to_240`](../../backend/tests/test_comparison.py#L36) |
| M19 | 1 | В сочетании с A04–A05 получаются проценты 10, 11 и 12, пределы 150, 149 и 148. Изменения налоговой базы нет. | [`test_m19_january_rate_changes_interest_but_not_taxes`](../../backend/tests/test_rate.py#L86)<br>[`test_interest_follows_fixing_dates`](../../backend/tests/test_rate.py#L36) |

## Поставки, территории и данные

| Код | № | Что проверяется и границы опыта | Тесты |
|---|---|---|---|
| M20 | 1 | Споры 12 из 100 ведут к вопросу о поставке. Подтверждение задержки вызывает повторную проверку допуска. | [`test_m20_many_disputes_lead_to_a_question_not_a_penalty`](../../backend/tests/test_agents.py#L375)<br>[`test_m20_confirmed_delay_repeats_admission`](../../backend/tests/test_agents.py#L396)<br>[`test_m20_courts_publish_and_supplier_answers`](../../backend/tests/test_api_v2.py#L586) |
| M21 | 1 | Север поставляет Югу 8 или 10 единиц. В первом случае у C дефицит 2, во втором проходит B + C. Сверку сумм по территориям см. в M27. | [`test_m21_supply_between_regions`](../../backend/tests/test_agents.py#L298) |
| M22 | 1 | При взносе региона 1 не хватает 1, при 2 федеральная часть равна 8. Прямые расходы проверяются отдельно. | [`test_m22_region_confirms_one_then_two`](../../backend/tests/test_agents.py#L431)<br>[`test_m22_direct_spending_needs_no_region`](../../backend/tests/test_agents.py#L452)<br>[`test_m22_subsidy_through_api`](../../backend/tests/test_api_v2.py#L598) |
| M23 | 2 | Карточка и протокол сохраняют действовавшее на дату основание. У семи норм сверяются источники по редакциям. Юридическая проверка остаётся у экспертов. | [`test_every_rule_has_a_basis_card`](../../backend/tests/test_knowledge.py#L329)<br>[`test_m23_future_edition_does_not_replace_the_reason`](../../backend/tests/test_knowledge.py#L339)<br>[`test_norm_is_the_one_in_force_on_the_day_of_the_run`](../../backend/tests/test_protocol.py#L228)<br>[`test_references_are_bound_to_the_seeded_edition`](../../backend/tests/test_reference_data.py#L77) |
| M24 | 1 | При росте базы с 900 до 1 000 доход T04 меняется со 171 до 190. Прирост 19 один раз учитывается в доходах и календаре. | [`test_m24_higher_profit_is_counted_once`](../../backend/tests/test_income_import.py#L43)<br>[`test_june_cash_follows_the_book_calendar`](../../backend/tests/test_cash.py#L272) |

## Права, утверждение и исполнение

| Код | № | Что проверяется и границы опыта | Тесты |
|---|---|---|---|
| M25 | 2 | Проверены старые маршруты, запрет действий от имени Минфина и доступ к разделам выгрузки. Видимость графа покрывают M01 и M31. | [`test_m25_old_routes_are_for_finance_only`](../../backend/tests/test_api_v2.py#L229)<br>[`test_other_agencies_cannot_act_for_finance`](../../backend/tests/test_api_v2.py#L173)<br>[`test_m25_everyone_gets_only_the_permitted_part`](../../backend/tests/test_protocol.py#L117) |
| M26 | 2 | Возврат с причиной, повторное согласование, подпись и открытие финансирования. Предыдущая роспись сохранена. | [`test_m26_whole_way_from_return_to_execution`](../../backend/tests/test_approval.py#L39)<br>[`test_new_signed_plan_replaces_the_previous_one`](../../backend/tests/test_approval.py#L76) |
| M27 | 1 | Сверены 10 000 в S0 и 9 961 в S3. Разрезы по сроку, ведомству, территории, программе и статье делят одну сумму. | [`test_m27_two_scenarios_add_up`](../../backend/tests/test_control.py#L32)<br>[`test_m27_cuts_divide_one_sum_and_are_not_added_together`](../../backend/tests/test_control.py#L43) |
| M28 | 1 | При 8 900 против 9 600 отклонение −700 и недобор 100. Проверяются запрос причины, мера, ответственный и срок. | [`test_m28_fact_below_guarantee_asks_for_a_reason`](../../backend/tests/test_execution.py#L36) |
| M29 | 1 | Из ожидаемых 8 сверх учтённых 5 добавлено 3. Неоплаченные договоры переносятся однократно, оплаченные исключены. Проект следующего года сохраняется как черновик, без выдачи новых полномочий на финансирование. | [`test_m29_next_year`](../../backend/tests/test_execution.py#L174)<br>[`test_transfer_builds_one_draft_and_preserves_history`](../../backend/tests/test_carryover.py#L19)<br>[`test_no_made_up_projects_and_no_double_increment`](../../backend/tests/test_carryover.py#L60) |
| M30 | 1 | Для ошибок −3 и +1 средняя −1, средняя абсолютная 2. Корректировка сохраняет прежний прогноз и платежи. | [`test_m30_mean_and_absolute_error`](../../backend/tests/test_next_year.py#L33)<br>[`test_m30_correction_keeps_forecast_and_payments`](../../backend/tests/test_execution.py#L124) |

## Граф, версии и надёжность

| Код | № | Что проверяется и границы опыта | Тесты |
|---|---|---|---|
| M31 | 2 | Сопоставление ROUTER и LIMITED с эталонными получателями. SQL-опыт из architecture запускается отдельно и заканчивается откатом. | [`test_m31_graph_gives_same_recipients_as_sql`](../../backend/tests/test_agents.py#L720)<br>[`test_m31_limited_role_sees_one_recipient`](../../backend/tests/test_knowledge.py#L207)<br>[`test_m31_sql_lab_matches_knowledge_reader_and_rolls_back`](../../backend/tests/test_knowledge.py#L99) |
| M32 | 1 | Новая связь меняет адресата события после публикации, прежний запуск использует свой граф. | [`test_m31_m32_new_link_changes_who_is_asked`](../../backend/tests/test_knowledge.py#L176)<br>[`test_m32_new_edge_changes_recipients_without_code`](../../backend/tests/test_agents.py#L729) |
| M33 | 1 | Цикл предшествования запрещён, встречные информационные связи допустимы. Обход и обмен завершаются. | [`test_m33_cycle_is_not_published`](../../backend/tests/test_knowledge.py#L218)<br>[`test_m33_mutual_information_is_allowed`](../../backend/tests/test_knowledge.py#L47)<br>[`test_m33_endless_exchange_is_stopped`](../../backend/tests/test_agents.py#L736) |
| M34 | 1 | Конфликт передаётся контролёру. Неизвестная операция блокирует публикацию. | [`test_m34_conflicting_obligations_go_to_controller`](../../backend/tests/test_agents.py#L745)<br>[`test_m34_unknown_operation_blocks_publication`](../../backend/tests/test_agents.py#L782)<br>[`test_m34_controller_sees_only_the_conflict`](../../backend/tests/test_rule_editions.py#L70) |
| M35 | 2 | Один запуск при повторе или двух одновременных запросах. Изменённое тело с тем же ключом получает 409. Доставка применяется один раз. | [`test_m35_same_key_does_not_repeat_action`](../../backend/tests/test_api_v2.py#L249)<br>[`test_m35_parallel_clicks_start_one_process`](../../backend/tests/test_api_v2.py#L274)<br>[`test_m35_repeated_message_is_applied_once`](../../backend/tests/test_agents.py#L583) |
| M36 | 2 | Изменение устаревшей версии отклонено. Поздний ответ остаётся в журнале без влияния на новую версию. | [`test_m36_new_revision_stops_old_process`](../../backend/tests/test_api_v2.py#L288)<br>[`test_m36_late_answer_is_logged_without_effect`](../../backend/tests/test_agents.py#L594)<br>[`test_concurrent_edit_returns_409_and_model_failure_rolls_back`](../../backend/tests/test_api.py#L210) |
| M37 | 2 | Моделируются истечение аренды после взятия сообщения и сбой до фиксации. Повтор завершает шаг однократно. | [`test_m37_message_returns_after_worker_stops`](../../backend/tests/test_api_v2.py#L346)<br>[`test_m37_failed_step_leaves_no_trace`](../../backend/tests/test_api_v2.py#L366) |
| M38 | 2 | Во временной базе развёрнута старая схема, миграции выполнены дважды. Сверены планы, запуски, факты и правила. Результат восстановления из копии на отдельном стенде зафиксирован в протоколе прогона. | [`test_m38_old_database_keeps_its_data`](../../backend/tests/test_api_v2.py#L866)<br>[`test_restricted_database_role_has_no_implicit_access`](../../backend/tests/test_competition.py#L97)<br>[`test_rebuild_uses_the_original_format_for_plans_before_provenance`](../../backend/tests/test_competition.py#L128)<br>[`test_reopen_saved_draft_by_revision_without_running_it`](../../backend/tests/test_api.py#L284) |

## Объёмы, расширение и запуск

| Код | № | Что проверяется и границы опыта | Тесты |
|---|---|---|---|
| M39 | 1 | Объём 6, эффект 12. Проверены границы и шаг. При остановке поиска до доказательства оптимум не объявляется. | [`test_m39_volume_is_six_and_proved`](../../backend/tests/test_search.py#L73)<br>[`test_m39_borders_and_rounding`](../../backend/tests/test_search.py#L87)<br>[`test_m39_without_proof_optimum_is_not_declared`](../../backend/tests/test_search.py#L96) |
| M40 | 1 | При кассе 20 или 40 проект за 30 с эффектом +5 получает второй график. Отдельно проверено согласование со строкой реального реестра. | [`test_m40_two_valid_schedules_compete_inside_portfolio`](../../backend/tests/test_horizon.py#L141)<br>[`test_m40_schedule_and_project_are_chosen_together`](../../backend/tests/test_search.py#L294) |
| M41 | 1 | Опыт с двумя регионами и транспортом. 8 рейсов дают дефицит, 10 подтверждают допуск, отсутствие разрешённой сводки оставляет неизвестность. Отдельный профиль и тест хранилища. | [`test_m41_confirmed_shortfall_then_extra_trips_and_recalculation`](../../backend/tests/test_transport.py#L37)<br>[`test_m41_no_authorized_confirmation_does_not_grant_or_deny`](../../backend/tests/test_transport.py#L75)<br>[`test_m41_postgres_routing_and_saved_history`](../../backend/tests/test_transport.py#L113) |
| M42 | 2 | После изменения роли доказательства скрываются при выгрузке. Отдельно проверены целостность расчёта и новая редакция правил. Эти опыты выполняются раздельно. | [`test_m42_rights_are_checked_at_the_download`](../../backend/tests/test_protocol.py#L127)<br>[`test_changed_result_is_noticed`](../../backend/tests/test_protocol.py#L223)<br>[`test_m20_decisions_use_the_approved_edition`](../../backend/tests/test_rule_editions.py#L14) |
| M43 | 2 | 17 строк Д1, повтор партии, расхождение G01 и защита последней публикации. Проверка книги пользователя и просмотр предпросмотра в React зависят от отдельного запуска. | [`test_seventeen_rows_give_the_known_budget`](../../backend/tests/test_income_import.py#L24)<br>[`test_m43_import_preview_and_publish`](../../backend/tests/test_api_v2.py#L781)<br>[`test_m43_broken_book_changes_nothing`](../../backend/tests/test_api_v2.py#L805) |
| M44 | 2 | Отдельный замер 30 запусков в двух сеансах см. в журнале M44. Скорость на компьютере защиты и фактическую смену роли проверяют на стенде. | [`test_background_worker_finishes_dialogue_by_itself`](../../backend/tests/test_api_v2.py#L425)<br>[`test_m37_message_returns_after_worker_stops`](../../backend/tests/test_api_v2.py#L346) |

## Где нужны дополнительные свидетельства

- **L08 и M38.** Подборка тестов проверяет сохранённый факт и переход со старой схемы. Для проверки конкретной инсталляции отдельно зафиксируй вход после перезапуска, восстановление из резервной копии и сверку истории. Команды приведены в [описании сервера](../backend.md).
- **M31.** [SQL-опыт](../architecture/graph_lab.sql) и [его эталонный вывод](../architecture/graph_result.txt) проверяют граф отдельно от теста приложения.
- **M43.** Автоматическая проверка сгенерированной тестовой книги не подтверждает обработку любой новой редакции оригинала. Путь к пользовательской книге и наличие файла проверяются в [тесте импорта](../../backend/tests/test_income_import.py). Проверку в браузере фиксируют отдельно.
- **M44.** См. [методику и результаты замера](m44.md) и [журнал отдельных запусков](m44.jsonl). Полученное время относится к указанному локальному стенду. Запуск на компьютере защиты требует отдельного измерения.
