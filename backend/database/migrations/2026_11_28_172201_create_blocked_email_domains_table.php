<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Email domains that can't sign up or get the trial, on top of the bundled temp-mail list:
 * blocked by an admin, or found to be temp mail by the live check (then kept for good).
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('blocked_email_domains', function (Blueprint $table) {
            $table->id();
            $table->string('domain')->unique();
            /** admin | auto (found by the live check) | allowed (an admin unblocked it) */
            $table->string('source', 16);
            $table->foreignId('created_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('blocked_email_domains');
    }
};
