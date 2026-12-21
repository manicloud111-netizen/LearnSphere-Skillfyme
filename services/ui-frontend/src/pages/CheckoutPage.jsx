
import React, { useState } from 'react';
import {
  useQuery,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  CreditCard,
  Trash2,
  CheckCircle,
  AlertCircle,
  Loader2,
} from 'lucide-react';
import { cartApi, paymentApi } from '../utils/api.js';

export default function CheckoutPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [step, setStep] = useState('cart');
  const [error, setError] = useState('');

  const {
    data: cart,
    isLoading,
    isError,
  } = useQuery({
    queryKey: ['cart'],
    queryFn: () => cartApi.get().then((res) => res.data),
  });

  // Remove an item from cart
  const removeMutation = useMutation({
    mutationFn: (itemId) => cartApi.remove(itemId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['cart'] });
    },
    onError: (err) => {
      setError(
        err.response?.data?.error || 'Unable to remove course.'
      );
    },
  });

  // Create payment, confirm payment, then enroll
  const checkoutMutation = useMutation({
    mutationFn: async () => {
      setError('');

      const courseIds = cart.items.map((item) => item.courseId);

      if (
        courseIds.length === 0 ||
        courseIds.some((id) => !id)
      ) {
        throw new Error('Your cart contains an invalid course.');
      }

      // Step 1: Create payment intent using server-verified prices
      const intentResponse = await paymentApi.createIntent({
        courseIds,
      });

      const intent = intentResponse.data;

      let paymentId = null;

      // Step 2: Confirm demo payment if payment is required
      if (intent.requiresPayment) {
        if (!intent.paymentId) {
          throw new Error('Payment intent was not created.');
        }

        setStep('payment');

        const confirmation = await paymentApi.confirm(
          intent.paymentId
        );

        if (
          !confirmation.data?.success ||
          confirmation.data?.payment?.status !== 'completed'
        ) {
          throw new Error('Demo payment confirmation failed.');
        }

        paymentId = intent.paymentId;
      }

      // Step 3: Enroll only after payment confirmation
      const checkoutResponse = await cartApi.checkout({
        paymentId,
      });

      if (!checkoutResponse.data?.success) {
        throw new Error(
          checkoutResponse.data?.message ||
          'Enrollment could not be completed.'
        );
      }

      return checkoutResponse.data;
    },

    onSuccess: () => {
      setStep('success');
      queryClient.invalidateQueries({ queryKey: ['cart'] });
      queryClient.invalidateQueries({ queryKey: ['enrollments'] });
    },

    onError: (err) => {
      setStep('cart');
      setError(
        err.response?.data?.error ||
        err.response?.data?.message ||
        err.message ||
        'Checkout failed. Please try again.'
      );
    },
  });

  // Success screen
  if (step === 'success') {
    return (
      <div className="max-w-lg mx-auto px-4 py-24 text-center">
        <div className="card p-10">
          <CheckCircle className="h-16 w-16 text-green-500 mx-auto mb-4" />

          <h1 className="text-2xl font-bold text-gray-900 mb-2">
            Enrollment Confirmed!
          </h1>

          <p className="text-gray-500 mb-6">
            Your course enrollment has been completed successfully.
          </p>

          <button
            onClick={() => navigate('/dashboard')}
            className="btn-primary w-full py-3"
          >
            Go to My Dashboard
          </button>
        </div>
      </div>
    );
  }

  // Loading screen
  if (isLoading) {
    return (
      <div className="max-w-5xl mx-auto px-4 py-20 text-center">
        <Loader2 className="h-8 w-8 animate-spin mx-auto mb-3" />
        <p>Loading your cart...</p>
      </div>
    );
  }

  // Cart loading error
  if (isError) {
    return (
      <div className="max-w-5xl mx-auto px-4 py-20 text-center">
        <p className="text-red-600">
          Unable to load your cart. Please refresh the page.
        </p>
      </div>
    );
  }

  const items = cart?.items || [];

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
      <h1 className="text-2xl font-bold text-gray-900 mb-8">
        Checkout
      </h1>

      {error && (
        <div className="mb-6 p-4 rounded-lg bg-red-50 text-red-700 flex items-start gap-2">
          <AlertCircle className="h-5 w-5 shrink-0" />
          <p>{error}</p>
        </div>
      )}

      {step === 'payment' && (
        <div className="mb-6 p-4 rounded-lg bg-blue-50 text-blue-800">
          Confirming your development demo payment. No real money
          will be charged.
        </div>
      )}

      {items.length === 0 ? (
        <div className="card p-10 text-center">
          <h2 className="text-xl font-semibold mb-2">
            Your cart is empty
          </h2>
          <p className="text-gray-500 mb-5">
            Add a course before proceeding to checkout.
          </p>
          <button
            onClick={() => navigate('/courses')}
            className="btn-primary px-6 py-3"
          >
            Browse Courses
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          {/* Cart items */}
          <div className="lg:col-span-2 space-y-4">
            {items.map((item) => (
              <div
                key={item.id}
                className="card p-4 flex items-center gap-4"
              >
                <div className="w-16 h-16 rounded-lg bg-brand-100 flex items-center justify-center shrink-0">
                  <CreditCard className="h-7 w-7 text-brand-600" />
                </div>

                <div className="flex-1 min-w-0">
                  <h3 className="font-medium text-gray-900 line-clamp-1">
                    {item.title || 'Course'}
                  </h3>
                  <p className="text-sm text-gray-500">
                    {item.instructor || ''}
                  </p>
                  <p className="text-xs text-gray-400 mt-1">
                    Price verified securely at checkout
                  </p>
                </div>

                <button
                  onClick={() => removeMutation.mutate(item.id)}
                  disabled={
                    removeMutation.isPending ||
                    checkoutMutation.isPending
                  }
                  className="text-gray-400 hover:text-red-500 transition-colors"
                  aria-label="Remove course"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>

          {/* Order summary */}
          <div className="lg:col-span-1">
            <div className="card p-6 sticky top-24">
              <h2 className="font-semibold text-gray-900 mb-4">
                Order Summary
              </h2>

              <p className="text-sm text-gray-600 mb-5">
                Final prices and total are calculated by the
                server using the Course Catalog.
              </p>

              <div className="border-t border-gray-200 pt-4 mb-5">
                <div className="flex justify-between text-sm text-gray-600">
                  <span>Courses</span>
                  <span>{items.length}</span>
                </div>
              </div>

              <div className="rounded-lg bg-yellow-50 text-yellow-800 p-3 text-xs mb-5">
                Development demo payment only. No real money
                will be charged. Do not use this flow for
                production payments.
              </div>

              <button
                onClick={() => checkoutMutation.mutate()}
                disabled={
                  checkoutMutation.isPending ||
                  removeMutation.isPending ||
                  items.length === 0
                }
                className="btn-primary w-full py-3 text-base disabled:opacity-50"
              >
                {checkoutMutation.isPending
                  ? 'Processing...'
                  : 'Pay with Demo Payment'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
