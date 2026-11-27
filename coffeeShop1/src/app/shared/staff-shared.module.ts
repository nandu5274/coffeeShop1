import { NgModule } from '@angular/core';
import { SharedModule } from './shared.module';
import { MembershipCreateComponent } from '../membership-create/membership-create.component';
import { PosKotComponent } from '../pos-kot/pos-kot.component';
import { PosDeliveryKotComponent } from '../pos-delivery-kot/pos-delivery-kot.component';
import { PaymentLoginComponent } from '../payment-login/payment-login.component';
import { DropboxMigrationComponent } from '../dropbox-migration/dropbox-migration.component';

/**
 * Staff-only components (POS, KOT, Migration, Staff Login) loaded only by lazy staff modules.
 * Kept separate from SharedModule so public routes (/, /dmenu, /menu) stay lean.
 */
@NgModule({
  declarations: [
    MembershipCreateComponent,
    PosKotComponent,
    PosDeliveryKotComponent,
    PaymentLoginComponent,
    DropboxMigrationComponent
  ],
  imports: [SharedModule],
  exports: [
    SharedModule,
    MembershipCreateComponent,
    PosKotComponent,
    PosDeliveryKotComponent,
    PaymentLoginComponent,
    DropboxMigrationComponent
  ]
})
export class StaffSharedModule {}
