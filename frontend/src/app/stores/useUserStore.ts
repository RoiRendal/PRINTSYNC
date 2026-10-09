import { useShallow } from 'zustand/react/shallow';
import { usersApi } from '../../features/users/api/usersApi';
import type { CreateUserInput, ProfilePhotoPayload, UpdateUserInput, UserSummary } from '../../features/users/types';
import { normalizeAccess } from '../../features/users/utils/access';
import { createListStore } from '../../shared/store/createListStore';
import { emitDataChange } from '../../shared/store/dataEvents';

interface UserActions {
  createUser: (payload: CreateUserInput) => Promise<UserSummary>;
  updateUser: (id: string, payload: UpdateUserInput) => Promise<UserSummary>;
  deleteUser: (id: string) => Promise<void>;
  /** Uploads a photo and patches the new URL onto the row in place. */
  setUserPhoto: (id: string, payload: ProfilePhotoPayload) => Promise<string | null>;
  /** Clears the photo and patches the row back to "no photo". */
  removeUserPhoto: (id: string) => Promise<void>;
  reset: () => void;
}

/** Trims and lower-cases the fields the backend normalises anyway. */
const normalizeCreatePayload = (payload: CreateUserInput): CreateUserInput => ({
  ...payload,
  name: payload.name.trim(),
  email: payload.email.trim().toLowerCase(),
  phone: payload.phone.trim(),
  position: payload.position.trim(),
  createdAt: payload.createdAt?.trim() || undefined,
});

export const useUserStore = createListStore<UserSummary, UserActions>({
  // Access lists coming from the API are clamped to what the role allows so the
  // user-management table never renders grants a staff member cannot hold.
  list: async (query) => {
    const response = await usersApi.list(query);
    return {
      ...response,
      data: response.data.map((user) => ({ ...user, access: normalizeAccess(user.role, user.access) })),
    };
  },
  fallbackErrorMessage: 'Users could not be loaded.',

  actions: ({ snapshot, mutateItems, setError }) => ({
    createUser: async (payload) => {
      const created = await usersApi.create(normalizeCreatePayload(payload));
      const normalized = { ...created, access: normalizeAccess(created.role, created.access) };
      mutateItems((items) => [normalized, ...items]);
      setError(null);
      emitDataChange('users');
      return normalized;
    },

    updateUser: async (id, payload) => {
      const updated = await usersApi.update(id, {
        ...payload,
        name: payload.name?.trim(),
        email: payload.email?.trim().toLowerCase(),
        phone: payload.phone?.trim(),
        position: payload.position?.trim(),
        password: payload.password?.trim() || undefined,
      });
      const normalized = { ...updated, access: normalizeAccess(updated.role, updated.access) };
      mutateItems((items) => items.map((current) => (current.id === id ? normalized : current)));
      setError(null);
      emitDataChange('users');
      return normalized;
    },

    deleteUser: async (id) => {
      await usersApi.remove(id);
      mutateItems((items) => items.filter((current) => current.id !== id));
      setError(null);
      emitDataChange('users');
    },

    /*
     * The photo endpoints answer with `{ id, imageUrl }`, not a whole
     * `UserSummary`, so these patch the single field onto the row already in the
     * list rather than replacing it. Replacing would need a second fetch, and
     * would blank every other column for as long as the server took to answer.
     */
    setUserPhoto: async (id, payload) => {
      const { imageUrl } = await usersApi.setPhoto(id, payload);
      mutateItems((items) => items.map((current) => (current.id === id ? { ...current, imageUrl } : current)));
      setError(null);
      emitDataChange('users');
      return imageUrl;
    },

    removeUserPhoto: async (id) => {
      await usersApi.removePhoto(id);
      mutateItems((items) => items.map((current) => (current.id === id ? { ...current, imageUrl: null } : current)));
      setError(null);
      emitDataChange('users');
    },

    reset: () => {
      snapshot().resetList();
    },
  }),
});

/** Drop-in replacement for the removed `UserContext`. */
export function useUserContext() {
  return useUserStore(
    useShallow((state) => ({
      users: state.items,
      total: state.total,
      page: state.page,
      limit: state.limit,
      isUsersLoading: state.isLoading,
      userError: state.error,
      refreshUsers: state.refresh,
      goToPage: state.goToPage,
      createUser: state.createUser,
      updateUser: state.updateUser,
      deleteUser: state.deleteUser,
      setUserPhoto: state.setUserPhoto,
      removeUserPhoto: state.removeUserPhoto,
    })),
  );
}
