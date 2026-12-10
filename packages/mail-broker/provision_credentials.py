#!/usr/bin/python3
"""Operator-only KeePassXC export over SSH into the isolated encrypted store."""
import argparse
import json
from pathlib import Path
import re
import resource
import shlex
import subprocess
import sys

REMOTE_IMPORT = r'''
import json,os,subprocess,sys
from pathlib import Path
os.umask(0o077)
resource_limit=512*1024
incoming=sys.stdin.buffer.read(resource_limit+1)
if len(incoming)>resource_limit or os.geteuid()!=0: raise SystemExit(1)
payload=json.loads(incoming)
config=json.loads(Path('/etc/agent-mail-broker/config.json').read_text())
allowed={alias for grant in config['grants'].values() for alias in grant['accounts']}
if set(payload['accounts'])!=set(payload['secrets']) or not set(payload['accounts'])<=allowed: raise SystemExit(1)
if not all(isinstance(s,str) and s and len(s)<=65536 for s in payload['secrets'].values()): raise SystemExit(1)
p=Path('/etc/credstore.encrypted/agent-mail/mail-secrets.cred')
if p.exists():
 old=subprocess.run(['systemd-creds','decrypt','--name=mail-secrets',str(p),'-'],stdout=subprocess.PIPE,stderr=subprocess.PIPE,check=True)
 merged=json.loads(old.stdout)
 for field in ('accounts','secrets'):
  merged[field]={k:v for k,v in merged[field].items() if k in allowed}
  merged[field].update(payload[field])
 payload=merged
if set(payload['accounts'])!=allowed: raise SystemExit(1)
data=json.dumps(payload).encode()
if len(data)>resource_limit: raise SystemExit(1)
tmp=p.with_suffix('.new')
if tmp.exists(): raise SystemExit(1)
result=subprocess.run(['systemd-creds','encrypt','--with-key=host','--name=mail-secrets','-',str(tmp)],input=data,stdout=subprocess.DEVNULL,stderr=subprocess.PIPE)
if result.returncode: raise SystemExit(1)
if p.exists():
 old_cipher=p.read_bytes()
 backup=p.with_suffix('.previous.cred')
 backup.write_bytes(old_cipher); backup.chmod(0o600)
os.replace(tmp,p)
fd=os.open(p.parent,os.O_RDONLY|os.O_DIRECTORY); os.fsync(fd); os.close(fd)
print('Encrypted credential import completed')
'''

def main():
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--library', type=Path, required=True)
    parser.add_argument('--accounts', type=Path, required=True)
    parser.add_argument('--identity', type=Path, required=True)
    parser.add_argument('--destination', required=True)
    parser.add_argument('--container', type=int, required=True)
    parser.add_argument('--account', action='append', required=True)
    args = parser.parse_args()
    if not re.fullmatch(r'[a-z][a-z0-9_-]*@[a-zA-Z0-9][a-zA-Z0-9.-]*', args.destination):
        raise ValueError('Invalid destination')
    if not 100 <= args.container <= 999999999 or not 1 <= len(args.account) <= 100:
        raise ValueError('Invalid scope')
    if not all(re.fullmatch(r'[a-zA-Z0-9_-]{1,64}', alias) for alias in args.account):
        raise ValueError('Invalid alias')
    profiles = json.loads(args.accounts.read_text())
    sys.path.insert(0, str(args.library.resolve()))
    from keepass_bridge import Vault
    payload = {'accounts': {}, 'secrets': {}}
    with Vault() as vault:
        vault.connect()
        for alias in args.account:
            profile = profiles[alias]
            entry = vault.get(profile)
            payload['secrets'][alias] = entry['password']
            payload['accounts'][alias] = {key: value for key, value in profile.items()
                                         if key in ('email', 'backend', 'host', 'server', 'from_aliases', 'draft_folder')}
    command = shlex.join(['pct', 'exec', str(args.container), '--', 'python3', '-c', REMOTE_IMPORT])
    result = subprocess.run(['ssh', '-T', '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes',
                             '-o', 'StrictHostKeyChecking=yes', '-i', str(args.identity.resolve()),
                             args.destination, command], input=json.dumps(payload).encode(),
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=120)
    if result.returncode:
        raise RuntimeError('Import failed')
    print('Encrypted credentials provisioned for %d authorized accounts. No credentials returned.' % len(payload['accounts']))

if __name__ == '__main__':
    try:
        main()
    except Exception:
        print('Credential provisioning failed; private details suppressed. Existing encrypted credentials are preserved.', file=sys.stderr)
        raise SystemExit(1)
