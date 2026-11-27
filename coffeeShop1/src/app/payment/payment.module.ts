import { NgModule } from '@angular/core';
import { RouterModule, Routes } from '@angular/router';
import { StaffSharedModule } from '../shared/staff-shared.module';
import { PaymentComponent } from './payment.component';
import { PosInvoiceModule } from '../pos-invoice/pos-invoice.module';

const routes: Routes = [{ path: '', component: PaymentComponent }];

@NgModule({
  declarations: [PaymentComponent],
  imports: [StaffSharedModule, PosInvoiceModule, RouterModule.forChild(routes)]
})
export class PaymentModule {}
