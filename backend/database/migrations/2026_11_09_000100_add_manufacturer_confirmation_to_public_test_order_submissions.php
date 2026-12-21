<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('public_test_order_submissions', function (Blueprint $table): void {
            $table->string('manufacturer_company')->nullable()->after('client_phone');
            $table->string('manufacturer_address')->nullable()->after('manufacturer_company');
            $table->string('confirmation_signature_path')->nullable()->after('manufacturer_address');
        });
    }

    public function down(): void
    {
        Schema::table('public_test_order_submissions', function (Blueprint $table): void {
            $table->dropColumn([
                'manufacturer_company',
                'manufacturer_address',
                'confirmation_signature_path',
            ]);
        });
    }
};
