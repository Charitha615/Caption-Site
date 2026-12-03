<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * When the owner last opened or changed the project. Projects left alone for
     * `captions.inactive_project_days` are deleted (projects:prune-inactive).
     */
    public function up(): void
    {
        Schema::table('projects', function (Blueprint $table) {
            $table->timestamp('last_active_at')->nullable()->after('settings')->index();
        });

        // Existing projects get the full period from today, so nothing is deleted on deploy.
        DB::table('projects')->whereNull('last_active_at')->update(['last_active_at' => now()]);
    }

    public function down(): void
    {
        Schema::table('projects', function (Blueprint $table) {
            $table->dropIndex(['last_active_at']);
            $table->dropColumn('last_active_at');
        });
    }
};
