<?php

namespace Tests\Feature\TestOrders;

use App\Models\Customer;
use App\Models\PublicSubmissionPhotoUpload;
use App\Models\PublicTestOrderSubmission;
use App\Models\Standard;
use App\Models\StandardItem;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;
use Laravel\Sanctum\Sanctum;
use Spatie\Permission\Models\Permission;
use Spatie\Permission\Models\Role;
use Spatie\Permission\PermissionRegistrar;
use Tests\TestCase;

class PublicTestOrderSubmissionTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        app(PermissionRegistrar::class)->forgetCachedPermissions();
    }

    protected function tearDown(): void
    {
        Carbon::setTestNow();

        parent::tearDown();
    }

    public function test_public_customer_lookup_does_not_reveal_customer_existence_or_details(): void
    {
        $this->customer();

        $this->postJson('/api/public/test-order-submissions/customer-lookup', ['phone' => '13800000000'])
            ->assertOk()
            ->assertJsonPath('data', null)
            ->assertJsonMissingPath('data.matched')
            ->assertJsonMissingPath('data.id')
            ->assertJsonMissingPath('data.name')
            ->assertJsonMissingPath('data.address')
            ->assertJsonMissingPath('data.phone')
            ->assertJsonMissingPath('data.contact');
    }

    public function test_verified_miniapp_login_suggests_only_customers_for_its_verified_phone(): void
    {
        $this->customer();
        Http::fake([
            'https://www.yanzhenjia.cn/api/user' => Http::response([
                'success' => true,
                'data' => ['user' => ['phone' => '13800000000']],
            ]),
        ]);

        $this->withToken('verified-miniapp-session')
            ->postJson('/api/public/test-order-submissions/customer-lookup', ['phone' => '13900000000'])
            ->assertOk()
            ->assertJsonPath('data.phone', '13800000000')
            ->assertJsonPath('data.customers.0.company', '中山市星河照明有限公司')
            ->assertJsonPath('data.customers.0.contact', '唐小姐')
            ->assertJsonPath('data.customers.0.address', '中山市古镇镇星河路 1 号');

        Http::assertSent(fn ($request): bool => $request->hasHeader('Authorization', 'Bearer verified-miniapp-session'));
    }

    public function test_invalid_miniapp_token_never_reveals_customer_details(): void
    {
        $this->customer();
        Http::fake([
            'https://www.yanzhenjia.cn/api/user' => Http::response(['success' => false], 401),
        ]);

        $this->withToken('invalid-miniapp-session')
            ->postJson('/api/public/test-order-submissions/customer-lookup', ['phone' => '13800000000'])
            ->assertOk()
            ->assertJsonPath('data', null);
    }

    public function test_public_customer_submission_creates_pending_submission_without_official_order(): void
    {
        Carbon::setTestNow(Carbon::parse('2026-06-25 10:00:00'));
        $customer = $this->customer();

        $this->postJson('/api/public/test-order-submissions', $this->payload())->assertCreated()
            ->assertJsonPath('data.status', 'pending')
            ->assertJsonPath('data.client_company', '中山市星河照明有限公司')
            ->assertJsonPath('data.samples_count', 2)
            ->assertJsonMissingPath('data.order_no');

        $this->assertDatabaseCount('test_orders', 0);
        $this->assertDatabaseCount('test_order_samples', 0);
        $this->assertDatabaseHas('public_test_order_submissions', [
            'matched_customer_id' => $customer->id,
            'client_company' => '中山市星河照明有限公司',
            'client_contact' => '唐小姐',
            'client_phone' => '13800000000',
            'status' => 'pending',
        ]);
        $this->assertDatabaseHas('audit_logs', [
            'action' => 'public_test_order_submissions.create',
            'module' => 'public_test_order_submissions',
        ]);
    }

    public function test_review_list_includes_matched_customer_details_for_profile_sync_decision(): void
    {
        $this->customer();
        $this->postJson('/api/public/test-order-submissions', $this->payload([
            'client_address' => '中山市新地址 2 号',
            'client_contact' => '李小姐',
        ]))->assertCreated();

        $reviewer = $this->userWithPermissions(['test_orders.read']);
        Sanctum::actingAs($reviewer);
        $this->getJson('/api/public-test-order-submissions')
            ->assertOk()
            ->assertJsonPath('data.0.matched_customer.address', '中山市古镇镇星河路 1 号')
            ->assertJsonPath('data.0.matched_customer.contact', '唐小姐');
    }

    public function test_same_phone_with_a_different_company_does_not_link_the_existing_customer(): void
    {
        $existing = $this->customer();
        $submissionId = $this->postJson('/api/public/test-order-submissions', $this->payload([
            'client_company' => '中山市新辰光电有限公司',
        ]))->assertCreated()->json('data.id');

        $this->assertDatabaseHas('public_test_order_submissions', [
            'id' => $submissionId,
            'matched_customer_id' => null,
        ]);

        $reviewer = $this->userWithPermissions(['test_orders.read', 'test_orders.create']);
        $this->postJsonAs($reviewer, "/api/public-test-order-submissions/{$submissionId}/accept")
            ->assertCreated();

        $newCustomer = Customer::query()->where('name', '中山市新辰光电有限公司')->sole();
        $this->assertNotSame($existing->id, $newCustomer->id);
        $this->assertDatabaseHas('test_orders', ['client_customer_id' => $newCustomer->id]);
        $this->assertDatabaseCount('customers', 2);
    }

    public function test_accepting_an_existing_customer_keeps_master_details_without_explicit_sync(): void
    {
        $customer = $this->customer();
        $submissionId = $this->postJson('/api/public/test-order-submissions', $this->payload([
            'client_address' => '中山市新地址 2 号',
            'client_contact' => '李小姐',
        ]))->assertCreated()->json('data.id');

        $reviewer = $this->userWithPermissions(['test_orders.read', 'test_orders.create']);
        $this->postJsonAs($reviewer, "/api/public-test-order-submissions/{$submissionId}/accept")
            ->assertCreated()
            ->assertJsonPath('data.test_order.client_company', '中山市星河照明有限公司');

        $this->assertSame('中山市古镇镇星河路 1 号', $customer->fresh()->address);
        $this->assertDatabaseHas('customer_contacts', [
            'customer_id' => $customer->id,
            'phone' => '13800000000',
            'name' => '唐小姐',
        ]);
        $this->assertDatabaseHas('test_orders', [
            'client_customer_id' => $customer->id,
            'client_address' => '中山市新地址 2 号',
            'client_contact' => '李小姐',
        ]);
    }

    public function test_reviewer_can_explicitly_sync_existing_customer_address_and_contact(): void
    {
        $customer = $this->customer();
        $submissionId = $this->postJson('/api/public/test-order-submissions', $this->payload([
            'client_address' => '中山市新地址 2 号',
            'client_contact' => '李小姐',
        ]))->assertCreated()->json('data.id');

        $reviewer = $this->userWithPermissions(['test_orders.read', 'test_orders.create']);
        $this->postJsonAs($reviewer, "/api/public-test-order-submissions/{$submissionId}/accept", [
            'sync_customer_profile' => true,
        ])->assertCreated();

        $this->assertSame('中山市新地址 2 号', $customer->fresh()->address);
        $this->assertDatabaseHas('customer_contacts', [
            'customer_id' => $customer->id,
            'phone' => '13800000000',
            'name' => '李小姐',
        ]);
        $this->assertDatabaseHas('audit_logs', ['action' => 'customers.update', 'subject_id' => (string) $customer->id]);
        $this->assertDatabaseHas('audit_logs', ['action' => 'customer_contacts.update']);
    }

    public function test_sync_preserves_existing_values_for_blank_fields_and_adds_missing_phone_contact(): void
    {
        $customer = Customer::query()->create([
            'name' => '中山市星河照明有限公司',
            'phone' => '13800000000',
            'address' => '中山市古镇镇星河路 1 号',
            'status' => 'active',
        ]);
        $customer->contacts()->create([
            'name' => '旧联系人',
            'phone' => '13900000000',
            'is_default' => true,
            'status' => 'active',
        ]);

        $submissionId = $this->postJson('/api/public/test-order-submissions', $this->payload([
            'client_address' => '',
            'client_contact' => '李小姐',
        ]))->assertCreated()->json('data.id');

        $reviewer = $this->userWithPermissions(['test_orders.read', 'test_orders.create']);
        $this->postJsonAs($reviewer, "/api/public-test-order-submissions/{$submissionId}/accept", [
            'sync_customer_profile' => true,
        ])->assertCreated();

        $this->assertSame('中山市古镇镇星河路 1 号', $customer->fresh()->address);
        $this->assertDatabaseHas('customer_contacts', [
            'customer_id' => $customer->id,
            'phone' => '13900000000',
            'name' => '旧联系人',
            'is_default' => true,
        ]);
        $this->assertDatabaseHas('customer_contacts', [
            'customer_id' => $customer->id,
            'phone' => '13800000000',
            'name' => '李小姐',
            'is_default' => false,
        ]);
    }

    public function test_review_acceptance_creates_a_new_customer_and_default_contact_only_after_approval(): void
    {
        $payload = $this->payload([
            'client_company' => '中山市新辰光电有限公司',
            'client_address' => '中山市古镇镇新辰路 8 号',
            'client_contact' => '李小姐',
            'client_phone' => '13900000000',
        ]);
        $submissionId = $this->postJson('/api/public/test-order-submissions', $payload)
            ->assertCreated()
            ->json('data.id');

        $this->assertDatabaseCount('customers', 0);
        $this->assertDatabaseCount('customer_contacts', 0);

        $reviewer = $this->userWithPermissions(['test_orders.read', 'test_orders.create']);
        $this->postJsonAs($reviewer, "/api/public-test-order-submissions/{$submissionId}/accept")
            ->assertCreated()
            ->assertJsonPath('data.status', 'accepted');

        $customer = Customer::query()->where('name', '中山市新辰光电有限公司')->sole();
        $this->assertSame('13900000000', $customer->phone);
        $this->assertSame('中山市古镇镇新辰路 8 号', $customer->address);
        $this->assertDatabaseHas('customer_contacts', [
            'customer_id' => $customer->id,
            'name' => '李小姐',
            'phone' => '13900000000',
            'is_default' => true,
        ]);
        $this->assertDatabaseHas('public_test_order_submissions', [
            'id' => $submissionId,
            'matched_customer_id' => $customer->id,
        ]);
        $this->assertDatabaseHas('test_orders', ['client_customer_id' => $customer->id]);
    }

    public function test_review_acceptance_converts_pending_submission_to_official_test_order(): void
    {
        Carbon::setTestNow(Carbon::parse('2026-06-25 10:00:00'));
        $this->customer();

        $submissionId = $this->postJson('/api/public/test-order-submissions', $this->payload())
            ->assertCreated()
            ->json('data.id');
        $reviewer = $this->userWithPermissions(['test_orders.read', 'test_orders.create']);

        $this->postJsonAs($reviewer, "/api/public-test-order-submissions/{$submissionId}/accept")
            ->assertCreated()
            ->assertJsonPath('data.status', 'accepted')
            ->assertJsonPath('data.test_order.client_company', '中山市星河照明有限公司')
            ->assertJsonPath('data.test_order.address_lab_name', '中山市鑫普达检测有限公司')
            ->assertJsonPath('data.test_order.address_contact', '鑫普达检测')
            ->assertJsonPath('data.test_order.address_detail', '广东省中山市古镇镇东兴东路33号7栋1层之一')
            ->assertJsonPath('data.test_order.samples.0.input_voltage', 'AC 220V');

        $this->assertDatabaseHas('public_test_order_submissions', [
            'id' => $submissionId,
            'status' => 'accepted',
            'accepted_by' => $reviewer->id,
        ]);
        $this->assertDatabaseHas('test_orders', [
            'client_company' => '中山市星河照明有限公司',
            'client_contact' => '唐小姐',
            'client_phone' => '13800000000',
            'sample_status' => 'not_received',
            'address_lab_name' => '中山市鑫普达检测有限公司',
            'address_contact' => '鑫普达检测',
            'address_detail' => '广东省中山市古镇镇东兴东路33号7栋1层之一',
        ]);
        $this->assertDatabaseHas('test_order_samples', [
            'sample_name' => '路灯',
            'input_voltage' => 'AC 220V',
            'power' => '100W',
        ]);
        $this->assertDatabaseHas('audit_logs', [
            'action' => 'public_test_order_submissions.accept',
            'module' => 'public_test_order_submissions',
            'actor_user_id' => $reviewer->id,
        ]);
    }

    public function test_accepted_public_submission_order_can_be_filtered_and_edited_with_standard_items_and_new_statuses(): void
    {
        $this->customer();
        $standard = Standard::query()->create([
            'std_no' => 'GB/T 7000.1-2023',
            'chinese_name' => '灯具 第1部分：一般要求与试验',
            'status' => 'active',
        ]);
        StandardItem::query()->create(['standard_id' => $standard->id, 'item_no' => '1', 'item_name' => '接地电阻']);
        StandardItem::query()->create(['standard_id' => $standard->id, 'item_no' => '2', 'item_name' => '绝缘电阻']);

        $submissionId = $this->postJson('/api/public/test-order-submissions', $this->payload())
            ->assertCreated()
            ->json('data.id');
        $reviewer = $this->userWithPermissions([
            'test_orders.read',
            'test_orders.create',
            'test_orders.update',
            'test_order_standards.read',
            'test_order_standards.create',
            'test_order_standards.update',
            'test_order_standards.delete',
            'test_order_samples.read',
            'test_order_samples.create',
            'test_order_samples.update',
            'test_order_samples.delete',
        ]);

        $orderId = $this->postJsonAs($reviewer, "/api/public-test-order-submissions/{$submissionId}/accept")
            ->assertCreated()
            ->assertJsonPath('data.test_order.sample_status', 'not_received')
            ->json('data.test_order.id');

        $this->getJsonAs($reviewer, '/api/test-orders?sample_status=not_received')
            ->assertOk()
            ->assertJsonPath('data.0.id', $orderId)
            ->assertJsonPath('data.0.standards', []);

        $this->putJsonAs($reviewer, "/api/test-orders/{$orderId}", [
            'sample_status' => 'outsourced',
            'planned_end_date' => '2026-06-26',
            'standards' => [[
                'standard_id' => $standard->id,
                'standard_code' => $standard->std_no,
                'standard_name' => $standard->chinese_name,
                'report_language' => 'zh',
                'qualifications' => ['CMA'],
            ]],
        ])->assertOk()
            ->assertJsonPath('data.sample_status', 'outsourced')
            ->assertJsonPath('data.planned_end_date', '2026-06-26')
            ->assertJsonPath('data.standards.0.items.0.item_name', '接地电阻')
            ->assertJsonPath('data.standards.0.items.1.item_name', '绝缘电阻');

        $this->getJsonAs($reviewer, '/api/test-orders?sample_status=outsourced')
            ->assertOk()
            ->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.id', $orderId)
            ->assertJsonPath('data.0.planned_end_date', '2026-06-26')
            ->assertJsonPath('data.0.standards.0.items.0.item_name', '接地电阻');

        $this->putJsonAs($reviewer, "/api/test-orders/{$orderId}", ['sample_status' => 'printed'])
            ->assertOk()
            ->assertJsonPath('data.sample_status', 'printed');

        $this->getJsonAs($reviewer, '/api/test-orders?sample_status=printed')
            ->assertOk()
            ->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.id', $orderId);

        $this->getJsonAs($reviewer, '/api/test-orders?sample_status=testing')
            ->assertOk()
            ->assertJsonCount(0, 'data');
    }

    public function test_public_submission_rejects_unbounded_sample_rows(): void
    {
        $payload = $this->payload([
            'samples' => array_fill(0, 21, [
                'sample_name' => '路灯',
                'specification' => 'LD',
                'model' => 'LD-100',
                'input_voltage' => 'AC 220V',
                'power' => '100W',
            ]),
        ]);

        $this->postJson('/api/public/test-order-submissions', $payload)
            ->assertStatus(422)
            ->assertJsonValidationErrors('samples');
    }

    public function test_submission_keeps_manufacturer_signature_and_sample_photo_for_review_and_acceptance(): void
    {
        Storage::fake('local');
        $photoId = $this->post('/api/public/test-order-submissions/photos', [
            'photo' => UploadedFile::fake()->image('lamp.jpg'),
        ], ['Accept' => 'application/json'])
            ->assertCreated()
            ->assertJsonMissingPath('data.path')
            ->json('data.id');
        $response = $this->post('/api/public/test-order-submissions', [
            ...$this->payload([
                'manufacturer_company' => '星河制造',
                'manufacturer_address' => '中山市古镇镇制造路 9 号',
                'samples' => [[
                    'sample_name' => '路灯',
                    'photo_ids' => [$photoId],
                ]],
            ]),
            'confirmation_signature' => UploadedFile::fake()->image('signature.png'),
        ], ['Accept' => 'application/json']);

        $response->assertCreated()
            ->assertJsonMissingPath('data.signature_url')
            ->assertJsonMissingPath('data.confirmation_signature_path');
        $submission = PublicTestOrderSubmission::query()->findOrFail($response->json('data.id'));
        $this->assertSame('星河制造', $submission->manufacturer_company);
        $this->assertSame('中山市古镇镇制造路 9 号', $submission->manufacturer_address);
        Storage::disk('local')->assertExists($submission->confirmation_signature_path);
        Storage::disk('local')->assertExists($submission->samples[0]['photos'][0]['path']);

        $reviewer = $this->userWithPermissions(['test_orders.read', 'test_orders.create']);
        Sanctum::actingAs($reviewer);
        $this->getJson('/api/public-test-order-submissions')
            ->assertOk()
            ->assertJsonPath('data.0.manufacturer_company', '星河制造')
            ->assertJsonPath('data.0.signature_url', "/api/public-test-order-submissions/{$submission->id}/signature")
            ->assertJsonPath('data.0.samples.0.photos.0.url', "/api/public-test-order-submissions/{$submission->id}/samples/0/photos/0")
            ->assertJsonMissingPath('data.0.samples.0.photos.0.path');
        $this->get("/api/public-test-order-submissions/{$submission->id}/signature")->assertOk();
        $this->get("/api/public-test-order-submissions/{$submission->id}/samples/0/photos/0")->assertOk();

        $this->postJson("/api/public-test-order-submissions/{$submission->id}/accept")
            ->assertCreated();
        $this->assertDatabaseHas('test_orders', [
            'manufacturer_company' => '星河制造',
            'manufacturer_address' => '中山市古镇镇制造路 9 号',
        ]);
    }

    public function test_sample_photos_upload_immediately_and_unsubmitted_files_are_pruned(): void
    {
        Storage::fake('local');
        $this->post('/api/public/test-order-submissions/photos', [
            'photo' => UploadedFile::fake()->image('big.jpg')->size(10241),
        ], ['Accept' => 'application/json'])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('photo');

        $photoIds = [];
        foreach (range(1, 11) as $index) {
            $photoIds[] = $this->post('/api/public/test-order-submissions/photos', [
                'photo' => UploadedFile::fake()->image("lamp-{$index}.jpg"),
            ], ['Accept' => 'application/json'])->assertCreated()->json('data.id');
        }
        $this->post('/api/public/test-order-submissions', $this->payload([
            'samples' => [[
                'sample_name' => '路灯',
                'photo_ids' => $photoIds,
            ]],
        ]), ['Accept' => 'application/json'])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('samples.0.photo_ids');

        $abandoned = PublicSubmissionPhotoUpload::query()->findOrFail($photoIds[10]);
        $abandoned->update(['expires_at' => now()->subMinute()]);
        $this->artisan('public-submissions:prune-photo-uploads')
            ->assertSuccessful();
        Storage::disk('local')->assertMissing($abandoned->path);
        $this->assertDatabaseMissing('public_submission_photo_uploads', ['id' => $abandoned->id]);
        $this->assertDatabaseHas('public_submission_photo_uploads', [
            'id' => $photoIds[0],
            'claimed_at' => null,
        ]);
    }

    public function test_public_photo_upload_rejects_scripts_and_strips_appended_payloads(): void
    {
        Storage::fake('local');
        $this->post('/api/public/test-order-submissions/photos', [
            'photo' => UploadedFile::fake()->createWithContent('shell.php', "<?php echo 'owned';"),
        ], ['Accept' => 'application/json'])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('photo');

        $image = UploadedFile::fake()->image('lamp.jpg');
        $polyglot = file_get_contents($image->getRealPath())."\n<?php echo 'owned';";
        $photoId = $this->post('/api/public/test-order-submissions/photos', [
            'photo' => UploadedFile::fake()->createWithContent('lamp.jpg', $polyglot),
        ], ['Accept' => 'application/json'])
            ->assertCreated()
            ->json('data.id');
        $stored = Storage::disk('local')->get(PublicSubmissionPhotoUpload::query()->findOrFail($photoId)->path);

        $this->assertIsString($stored);
        $this->assertStringNotContainsString('<?php', $stored);
        $this->assertNotFalse(@imagecreatefromstring($stored));
    }

    private function customer(): Customer
    {
        $customer = Customer::query()->create([
            'name' => '中山市星河照明有限公司',
            'address' => '中山市古镇镇星河路 1 号',
            'phone' => '0760-88886666',
            'status' => 'active',
        ]);
        $customer->contacts()->create([
            'name' => '唐小姐',
            'phone' => '13800000000',
            'is_default' => true,
            'status' => 'active',
        ]);

        return $customer;
    }

    private function payload(array $overrides = []): array
    {
        return [
            'client_company' => '中山市星河照明有限公司',
            'client_address' => '中山市古镇镇星河路 1 号',
            'client_contact' => '唐小姐',
            'client_phone' => '13800000000',
            'samples' => [
                [
                    'sample_name' => '路灯',
                    'specification' => 'LD',
                    'model' => 'LD-100',
                    'input_voltage' => 'AC 220V',
                    'power' => '100W',
                ],
                [
                    'sample_name' => '控制器',
                    'specification' => 'CTRL',
                    'model' => 'C-1',
                    'input_voltage' => 'DC 12V',
                    'power' => '10W',
                ],
            ],
            ...$overrides,
        ];
    }

    private function userWithPermissions(array $permissions): User
    {
        $role = Role::create(['name' => 'public_submission_reviewer_'.str()->random(8), 'guard_name' => 'web']);
        $role->givePermissionTo(collect($permissions)->map(
            fn (string $permission): Permission => Permission::findOrCreate($permission, 'web')
        ));

        $user = User::factory()->create();
        $user->assignRole($role);

        return $user;
    }

    private function postJsonAs(User $user, string $uri, array $data = [])
    {
        Sanctum::actingAs($user);

        return $this->postJson($uri, $data);
    }

    private function getJsonAs(User $user, string $uri)
    {
        Sanctum::actingAs($user);

        return $this->getJson($uri);
    }

    private function putJsonAs(User $user, string $uri, array $data = [])
    {
        Sanctum::actingAs($user);

        return $this->putJson($uri, $data);
    }
}
