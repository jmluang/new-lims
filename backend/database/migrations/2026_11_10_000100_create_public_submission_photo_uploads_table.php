<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('public_submission_photo_uploads', function (Blueprint $table): void {
            $table->uuid('id')->primary();
            $table->string('path');
            $table->string('original_name')->nullable();
            $table->unsignedInteger('size');
            $table->string('uploaded_ip', 64)->nullable();
            $table->timestamp('expires_at');
            $table->timestamp('claimed_at')->nullable();
            $table->foreignId('submission_id')->nullable()->constrained('public_test_order_submissions')->nullOnDelete();
            $table->timestamps();

            $table->index(['claimed_at', 'expires_at']);
            $table->index(['uploaded_ip', 'claimed_at']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('public_submission_photo_uploads');
    }
};
