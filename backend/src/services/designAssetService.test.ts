import assert from 'node:assert/strict';
import test from 'node:test';
import type { SupabaseClient } from '@supabase/supabase-js';
import { signDesignAssetUrl } from './designAssetService.js';

test('signed design URLs come from the stored object path, not the public URL', async () => {
  const signedPath: string[] = [];
  const supabase = {
    storage: {
      from(bucket: string) {
        assert.equal(bucket, 'design-assets');
        return {
          createSignedUrl(path: string, expiresIn: number) {
            signedPath.push(path);
            assert.equal(expiresIn, 3600);
            return Promise.resolve({ data: { signedUrl: 'https://supabase.test/signed?token=abc' }, error: null });
          },
        };
      },
    },
  } as unknown as SupabaseClient;

  const url = await signDesignAssetUrl(
    supabase,
    'https://supabase.test/storage/v1/object/public/design-assets/actor/design.png',
  );

  assert.equal(url, 'https://supabase.test/signed?token=abc');
  assert.deepEqual(signedPath, ['actor/design.png']);
});

test('legacy rooted design artwork is returned unchanged', async () => {
  const supabase = {
    storage: {
      from() {
        return {
          createSignedUrl() {
            assert.fail('legacy paths must not be signed');
          },
        };
      },
    },
  } as unknown as SupabaseClient;
  assert.equal(await signDesignAssetUrl(supabase, '/design-images/sample.png'), '/design-images/sample.png');
});
