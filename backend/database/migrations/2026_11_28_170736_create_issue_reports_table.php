<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Problems users report from the editors ("Report a problem"): what happened, where, an optional
 * screenshot or short screen recording (a private file), and the admin's answer once resolved.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('issue_reports', function (Blueprint $table) {
            $table->id();
            $table->uuid('uuid')->unique();
            $table->foreignId('user_id')->constrained()->cascadeOnDelete();
            /** caption-studio | video-editor | app */
            $table->string('source', 32);
            $table->text('description');
            $table->string('page_url', 500)->nullable();
            /** Browser, screen size, project … for reproducing the problem. */
            $table->json('context')->nullable();
            $table->string('attachment_path')->nullable();
            $table->string('attachment_mime', 100)->nullable();
            $table->unsignedBigInteger('attachment_size')->nullable();
            /** open | in_progress | resolved */
            $table->string('status', 20)->default('open')->index();
            $table->text('admin_reply')->nullable();
            $table->timestamp('resolved_at')->nullable();
            $table->foreignId('resolved_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamps();
            $table->index(['user_id', 'created_at']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('issue_reports');
    }
};
