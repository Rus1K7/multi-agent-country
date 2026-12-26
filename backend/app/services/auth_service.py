"""Вход и сессии. Пароли и токены хранятся только в виде хешей."""
import hashlib
import hmac
import secrets

from ..dao.database import connection, cursor
from ..errors import ApiError

SESSION_HOURS = 8
DEMO_USERS = (
    ("minfin", "Сотрудник Минфина", "FINANCE"),
    ("minzdrav", "Сотрудник Минздрава", "HEALTH"),
    ("minnauki", "Сотрудник Миннауки", "SCIENCE"),
    ("minobr", "Сотрудник Минобра", "EDU"),
    ("mintrud", "Сотрудник Минтруда", "LABOUR"),
    ("kazna", "Сотрудник Казначейства", "TREASURY"),
    ("sud", "Сотрудник Судебного департамента", "COURTS"),
    ("sever", "Сотрудник Администрации Севера", "NORTH"),
    ("yug", "Сотрудник Администрации Юга", "SOUTH"),
    ("fond", "Управляющий инвестиционным фондом", "FUND"),
    ("mchs", "Сотрудник Службы ЧС", "EMERGENCY"),
    ("cb", "Сотрудник Центрального банка", "BANK"),
)


def _scrypt(password, salt):
    return hashlib.scrypt(password.encode(), salt=salt, n=2 ** 14, r=8, p=1).hex()


def hash_password(password):
    salt = secrets.token_bytes(16)
    return f"{salt.hex()}${_scrypt(password, salt)}"


def _matches(password, stored):
    salt, digest = stored.split("$")
    return hmac.compare_digest(_scrypt(password, bytes.fromhex(salt)), digest)


def _digest(token):
    return hashlib.sha256(token.encode()).hexdigest()


# Неизвестный логин проверяется так же долго, как известный.
_NOBODY = hash_password(secrets.token_hex(16))


def ensure_demo_users(password):
    """Учебные входы для ведомств и регионов. Без DEMO_PASSWORD не создаются."""
    with connection() as conn, conn.cursor() as cur:
        for login, name, agency in DEMO_USERS:
            cur.execute(
                """INSERT INTO users (login, name, agency_code, password_hash) VALUES (%s,%s,%s,%s)
                   ON CONFLICT (login) DO UPDATE SET password_hash = EXCLUDED.password_hash""",
                (login, name, agency, hash_password(password)))


def login(name, password):
    with connection() as conn, cursor(conn) as cur:
        cur.execute("SELECT id, password_hash FROM users WHERE login = %s AND active", (name,))
        user = cur.fetchone()
        if not _matches(password, user["password_hash"] if user else _NOBODY) or not user:
            raise ApiError(401, "bad_credentials", None, "Неверный логин или пароль.")
        token = secrets.token_urlsafe(32)
        cur.execute("DELETE FROM sessions WHERE expires_at < now()")
        cur.execute("INSERT INTO sessions (token_hash, user_id, expires_at) "
                    "VALUES (%s, %s, now() + make_interval(hours => %s))",
                    (_digest(token), user["id"], SESSION_HOURS))
    return {"token": token, "user": describe(authenticate(token))}


def authenticate(token):
    """Пользователь действующей сессии. Ведомство берётся только отсюда."""
    with connection() as conn, cursor(conn) as cur:
        cur.execute(
            """SELECT u.id, u.name, u.login, u.role, u.agency_code AS agency, a.name AS agency_name
               FROM sessions s JOIN users u ON u.id = s.user_id
               JOIN agencies a ON a.code = u.agency_code
               WHERE s.token_hash = %s AND s.expires_at > now() AND u.active""",
            (_digest(token),))
        user = cur.fetchone()
    if user is None:
        raise ApiError(401, "unauthorized", None, "Войдите в систему.")
    return dict(user, token=token)


def logout(user):
    with connection() as conn, conn.cursor() as cur:
        cur.execute("DELETE FROM sessions WHERE token_hash = %s", (_digest(user["token"]),))


def describe(user):
    finance = user["agency"] == "FINANCE"
    return {**{k: user[k] for k in ("name", "login", "role", "agency", "agency_name")},
            "actions": ["create_plan", "edit_plan", "start_process"] if finance
            else ["respond", "edit_facts"]}
