import process from 'node:process';
import { createGuestTokenKey, createPassphraseVerifier } from '@backyard-connect/core/server';

const passphrase = process.env.BACKYARD_OWNER_PASSPHRASE;
if (!passphrase) {
  process.stderr.write('Supply BACKYARD_OWNER_PASSPHRASE through your local environment.\n');
  process.exitCode = 1;
} else {
  const verifier = await createPassphraseVerifier(passphrase);
  process.stdout.write('BACKYARD_OWNER_VERIFIER=' + verifier + '\nBACKYARD_GUEST_TOKEN_KEY=' + createGuestTokenKey() + '\n');
}
