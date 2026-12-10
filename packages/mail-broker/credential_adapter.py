#!/usr/bin/python3
"""Run the installed mail CLI with service credentials, without a desktop vault."""
import json
import os
from pathlib import Path
import sys

sys.path.insert(0, os.environ['AGENT_MAIL_LIBRARY'])
import keepass_bridge

payload = json.loads((Path(os.environ['CREDENTIALS_DIRECTORY']) / 'mail-secrets').read_text())
secrets = list(payload['secrets'].values())
for value in list(secrets):
    try:
        oauth = json.loads(value)
        secrets.extend(item for key, item in oauth.items()
                       if isinstance(item, str) and ('token' in key or 'secret' in key))
    except (ValueError, AttributeError):
        pass

class CredentialVault:
    def __init__(self, **kwargs):
        pass
    def __enter__(self):
        return self
    def __exit__(self, *args):
        pass
    def connect(self):
        pass
    def get(self, account):
        alias = account.get('_broker_alias')
        secret = payload['secrets'].get(alias)
        if not isinstance(secret, str) or not secret:
            raise keepass_bridge.SafeError('Credential unavailable for this account.')
        return {'login': account['email'], 'password': secret}

keepass_bridge.Vault = CredentialVault
import agent_mail
import google_oauth

original_access_token = google_oauth.access_token

def access_token(secret):
    token = original_access_token(secret)
    secrets.append(token)
    return token

google_oauth.access_token = access_token

class Profiles:
    def read_text(self):
        return json.dumps({alias: {**account, '_broker_alias': alias}
                           for alias, account in payload['accounts'].items()})

def redact(value):
    if isinstance(value, str):
        for secret in secrets:
            if secret:
                value = value.replace(secret, '[REDACTED]')
        return value
    if isinstance(value, dict):
        return {redact(key): redact(item) for key, item in value.items()}
    if isinstance(value, list):
        return [redact(item) for item in value]
    return value

def emit(value):
    print(json.dumps(redact(value), ensure_ascii=False), flush=True)

agent_mail.CONFIG = Profiles()
agent_mail.HIMALAYA = Path(os.environ['AGENT_MAIL_HIMALAYA'])
agent_mail.emit = emit
raise SystemExit(agent_mail.entrypoint())
