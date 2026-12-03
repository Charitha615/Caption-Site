<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('live_notices', function (Blueprint $table) {
            $table->id();
            $table->string('message', 500);
            // info | warning | critical — controls the banner colour and urgency.
            $table->string('level', 20)->default('info');
            // Whether a user may close the banner. Maintenance notices are usually not dismissible.
            $table->boolean('dismissible')->default(true);
            // Only one notice is shown at a time: the newest active one still inside its time window.
            $table->boolean('active')->default(true);
            $table->timestamp('starts_at')->nullable();
            $table->timestamp('expires_at')->nullable();
            $table->foreignId('created_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamps();

            $table->index(['active', 'expires_at']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('live_notices');
    }
};
