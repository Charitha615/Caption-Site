<?php

use Illuminate\Contracts\Encryption\DecryptException;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Whether the user's own Gemini key is on Google's free tier or has billing on.
     *
     * gemini_key_hash: sha256 of the key, so a Gemini response (which only carries the key) can be
     *   matched to its user — e.g. a 429 that names a "-FreeTier" quota marks that key as free.
     * gemini_key_tier: free | paid | null (not known yet; treated like free).
     */
    public function up(): void
    {
        Schema::table('users', function (Blueprint $table) {
            $table->char('gemini_key_hash', 64)->nullable()->after('gemini_key_checked_at')->index();
            $table->string('gemini_key_tier', 10)->nullable()->after('gemini_key_hash');
            $table->timestamp('gemini_key_tier_checked_at')->nullable()->after('gemini_key_tier');
        });

        // Hash the keys already saved (a key encrypted under another APP_KEY is skipped).
        DB::table('users')->whereNotNull('gemini_api_key')->select(['id', 'gemini_api_key'])->orderBy('id')
            ->chunkById(200, function ($users) {
                foreach ($users as $user) {
                    try {
                        $key = Crypt::decryptString($user->gemini_api_key);
                    } catch (DecryptException) {
                        continue;
                    }
                    DB::table('users')->where('id', $user->id)->update(['gemini_key_hash' => hash('sha256', $key)]);
                }
            });
    }

    public function down(): void
    {
        Schema::table('users', function (Blueprint $table) {
            $table->dropIndex(['gemini_key_hash']);
            $table->dropColumn(['gemini_key_hash', 'gemini_key_tier', 'gemini_key_tier_checked_at']);
        });
    }
};
