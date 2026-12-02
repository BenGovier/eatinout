// "use client";
// import {
//   Search,
//   SlidersHorizontal,
//   X,
//   Tag,
//   Heart,
//   ArrowDownWideNarrow,
// } from "lucide-react";
// import { Button } from "@/components/ui/button";
// import { Input } from "@/components/ui/input";
// import { Badge } from "@/components/ui/badge";
// import {
//   Select,
//   SelectContent,
//   SelectItem,
//   SelectTrigger,
//   SelectValue,
// } from "@/components/ui/select";
// import {
//   useState,
//   useEffect,
//   useCallback,
//   useMemo,
//   useRef,
//   useLayoutEffect,
// } from "react";
// import { keepPreviousData, useQuery } from "@tanstack/react-query";
// import { useRouter } from "next/navigation";
// import { useScrollPreservation } from "@/hooks/use-scroll-preservation";
// import { FlavourSection } from "@/components/FlavourSection";
// import { AuthCarouselList } from "@/components/AuthCarouselList";
// import { RestaurantCardSkeleton } from "@/components/restaurant-card-skeleton";
// import Image from "next/image";
// import { toast } from "react-toastify";
// import { useAuth } from "@/context/auth-context";
// import {
//   DEFAULT_MAP_CENTER_LAT_LNG,
//   DEFAULT_MAP_LOCATION_LABEL,
//   DEFAULT_MAP_DISTANCE_FILTER_SELECTION,
//   DEFAULT_RESTAURANT_DISTANCE_FILTER_MILES,
//   RESTAURANT_DISTANCE_FILTER_ALL,
//   RESTAURANT_DISTANCE_OPTIONS_MILES,
//   isRestaurantDistanceFilterSelection,
//   type RestaurantDistanceFilterSelection,
// } from "@/lib/constants";
// import {
//   USER_LAT_LNG_SESSION_KEY,
//   USER_LOCATION_STORAGE_EVENT,
// } from "@/lib/user-location-session";
// import dynamic from "next/dynamic";
// import { Drawer, DrawerContent } from "@/components/ui/drawer";
// import {
//   Popover,
//   PopoverContent,
//   PopoverTrigger,
// } from "@/components/ui/popover";
// import { useIsMobile } from "@/components/ui/use-mobile";
// import { cn } from "@/lib/utils";
// import { applyMapClientRestaurantFilters } from "@/lib/map-client-restaurant-filter";
// import {
//   MAP_LIST_VIRTUAL_THRESHOLD,
//   MapRestaurantsVirtualList,
// } from "@/components/map-restaurants-virtual-list";

// const UserLocationMap = dynamic(
//   () => import("@/components/user-location-map"),
//   {
//     ssr: false,
//   },
// );

// type Category = {
//   id: string;
//   name: string;
// };

// type OfferData = {
//   id: string;
//   title: string;
//   tags?: string[];
//   startDate?: string;
//   expiryDate?: string;
//   status?: string;
//   totalCodes: number | null;
//   codesRedeemed: number;
//   expiresAt?: string;
//   isUnlimited?: boolean;
//   validHours?: string;
// };

// type Restaurant = {
//   id: string;
//   slug: string;
//   name: string;
//   /** Miles from search origin (user or default); computed on API only. */
//   distanceMiles?: number;
//   lat?: number | null;
//   lng?: number | null;
//   cuisine?: string;
//   location?: string;
//   address?: string;
//   city?: string;
//   state?: string;
//   zipCode?: string;
//   addressLink?: string;
//   area?: string | string[];
//   /** Map API (`mapList`): category ObjectIds for client-side filtering. */
//   categoryIds?: string[];
//   /** Map API: raw offer valid-days blobs for client-side day filters. */
//   validDays?: unknown;
//   rating?: number;
//   dealsCount: number;
//   offers: OfferData[];
//   imageUrl: string;
//   dineIn?: boolean;
//   dineOut?: boolean;
//   priceRange?: string;
//   openingHours?: string;
//   category?: Category[];
//   deliveryAvailable?: boolean;
// };

// type RestaurantsListPageResponse = {
//   success: boolean;
//   message?: string;
//   restaurants: Restaurant[];
//   pagination: {
//     currentPage: number;
//     totalPages: number;
//     hasNextPage: boolean;
//     hasPrevPage?: boolean;
//     limit?: number;
//     totalRestaurants?: number;
//   };
// };

// const DEFAULT_RESTAURANT_LIST_SORT = "closest" as const;
// type RestaurantListSort = typeof DEFAULT_RESTAURANT_LIST_SORT;

// function isRestaurantListSort(v: unknown): v is RestaurantListSort {
//   return v === DEFAULT_RESTAURANT_LIST_SORT;
// }

// /** Session restore: map default is All; legacy saves used 25 mi as the old default. */
// function restoredMapMaxDistanceMiles(
//   raw: unknown,
// ): RestaurantDistanceFilterSelection {
//   if (raw === DEFAULT_RESTAURANT_DISTANCE_FILTER_MILES) {
//     return DEFAULT_MAP_DISTANCE_FILTER_SELECTION;
//   }
//   if (isRestaurantDistanceFilterSelection(raw)) {
//     return raw;
//   }
//   return DEFAULT_MAP_DISTANCE_FILTER_SELECTION;
// }

// type RestaurantsListFilters = {
//   search: string;
//   categoryId: string;
//   dineIn: boolean;
//   dineOut: boolean;
//   days: string;
//   mealTimes: string;
//   maxDistanceMiles: RestaurantDistanceFilterSelection;
//   userLat: number;
//   userLng: number;
//   sortBy: RestaurantListSort;
// };

// const RESTAURANTS_LIST_QUERY_KEY_ROOT = ["restaurants", "all"] as const;

// /** Mobile map drawer snap fractions (vaul: fraction of viewport height). */
// const MOBILE_RESTAURANTS_DRAWER_PEEK = 0.26;
// const MOBILE_RESTAURANTS_DRAWER_EXPANDED = 0.9;

// function buildRestaurantsListParams(
//   f: RestaurantsListFilters,
// ): URLSearchParams {
//   const params = new URLSearchParams();
//   if (f.search) params.append("search", f.search);
//   if (f.categoryId) params.append("categoryId", f.categoryId);
//   if (f.dineIn) params.append("dineIn", "true");
//   if (f.dineOut) params.append("dineOut", "true");
//   if (f.days) params.append("days", f.days);
//   if (f.mealTimes) params.append("mealTimes", f.mealTimes);
//   params.append("maxDistanceMiles", String(f.maxDistanceMiles));
//   params.append("userLat", String(f.userLat));
//   params.append("userLng", String(f.userLng));
//   params.append("sortBy", f.sortBy);
//   /** Slim DB projection + payload for /map list only (see `/api/restaurants/all`). */
//   params.append("mapList", "1");
//   return params;
// }

// async function fetchRestaurantsList(
//   f: RestaurantsListFilters,
//   signal?: AbortSignal,
// ): Promise<RestaurantsListPageResponse> {
//   const params = buildRestaurantsListParams(f);
//   const response = await fetch(`/api/restaurants/all?${params.toString()}`, {
//     method: "GET",
//     headers: { "Content-Type": "application/json" },
//     signal,
//   });
//   if (!response.ok) {
//     const errorData = await response.json().catch(() => ({}));
//     throw new Error(
//       (errorData as { message?: string }).message ||
//         `Server error: ${response.status}`,
//     );
//   }
//   const data = (await response.json()) as RestaurantsListPageResponse;

//   if (!data.success || !Array.isArray(data.restaurants)) {
//     throw new Error(data.message || "Invalid response format");
//   }
//   return data;
// }

// type AreaOption = {
//   value: string;
//   label: string;
// };

// type CuisineOption = {
//   value: string;
//   label: string;
// };

// function useDebounce<T>(value: T, delay: number): T {
//   const [debouncedValue, setDebouncedValue] = useState<T>(value);

//   useEffect(() => {
//     const handler = setTimeout(() => {
//       setDebouncedValue(value);
//     }, delay);

//     return () => {
//       clearTimeout(handler);
//     };
//   }, [value, delay]);

//   return debouncedValue;
// }

// interface FilterState {
//   searchTerm: string;
//   selectedCuisines: string[];
//   selectedCuisineIds: string[];
//   selectedDays: string[];
//   selectedDayValues: string[];
//   selectedDining: string[];
//   selectedMealTimes: string[];
//   maxDistanceMiles: RestaurantDistanceFilterSelection;
//   listSort: RestaurantListSort;
// }

// interface MetaState {
//   areas: AreaOption[];
//   areasLoading: boolean;
//   areasError: string | null;
//   cuisineTypes: CuisineOption[];
//   cuisineTypesLoading: boolean;
//   cuisineTypesError: string | null;
//   // categories: Array<{
//   //   _id: string
//   //   id: string
//   //   name: string
//   //   restaurantCount: number
//   //   offersCount: number
//   //   isGlobal: boolean
//   //   priority?: number
//   // }>
//   // categoriesLoading: boolean
//   // categoriesError: string | null
// }

// interface UIState {
//   showFilters: boolean;
//   showMobileMenu: boolean;
//   showAllCuisines: boolean;
//   unlockModalRestaurant: Restaurant | null;
// }

// const DAYS_AVAILABLE = [
//   { value: "monday", label: "Mon" },
//   { value: "tuesday", label: "Tue" },
//   { value: "wednesday", label: "Wed" },
//   { value: "thursday", label: "Thu" },
//   { value: "friday", label: "Fri" },
//   { value: "saturday", label: "Sat" },
//   { value: "sunday", label: "Sun" },
// ] as const;

// const MEAL_TIMES = [
//   "Morning 7am-12pm",
//   "Afternoon 12pm-5pm",
//   "Evening 5pm-late!",
// ] as const;

// export default function MapPage() {
//   const { saveScrollPosition, clearScrollPosition } = useScrollPreservation();
//   const router = useRouter();
//   const { user, isAuthenticated, authLoading } = useAuth();
//   const isMobile = useIsMobile();
//   const [isNarrowViewport, setIsNarrowViewport] = useState(false);
//   useLayoutEffect(() => {
//     const mq = window.matchMedia("(max-width: 767px)");
//     const apply = () => setIsNarrowViewport(mq.matches);
//     apply();
//     mq.addEventListener("change", apply);
//     return () => mq.removeEventListener("change", apply);
//   }, []);
//   const mobileDrawerScrollRef = useRef<HTMLDivElement>(null);
//   const [mobileDrawerSnap, setMobileDrawerSnap] = useState<
//     number | string | null
//   >(MOBILE_RESTAURANTS_DRAWER_PEEK);

//   const isMobileDrawerExpandedForInnerScroll = useMemo(() => {
//     if (typeof mobileDrawerSnap !== "number") return false;
//     return mobileDrawerSnap >= MOBILE_RESTAURANTS_DRAWER_EXPANDED - 0.02;
//   }, [mobileDrawerSnap]);

//   useEffect(() => {
//     if (!isMobile) return;
//     const el = mobileDrawerScrollRef.current;
//     if (!el) return;

//     const onWheel = (e: WheelEvent) => {
//       if (isMobileDrawerExpandedForInnerScroll) return;
//       if (e.deltaY < 0) {
//         e.preventDefault();
//         setMobileDrawerSnap(MOBILE_RESTAURANTS_DRAWER_EXPANDED);
//       }
//     };

//     el.addEventListener("wheel", onWheel, { passive: false });
//     return () => el.removeEventListener("wheel", onWheel);
//   }, [isMobile, isMobileDrawerExpandedForInnerScroll]);
//   // UIState ke saath yeh state add karein
//   const [favorites, setFavorites] = useState<Set<string>>(new Set());
//   const [favoritesLoading, setFavoritesLoading] = useState<Set<string>>(
//     new Set(),
//   );

//   // User ke favorites fetch karein
//   useEffect(() => {
//     const fetchFavorites = async () => {
//       if (!user) return;

//       try {
//         const res = await fetch("/api/favorites", {
//           headers: { "Content-Type": "application/json" },
//         });
//         const data = await res.json();

//         if (data.success && data.restaurants) {
//           const favIds: any = new Set(
//             data.restaurants.map((r: any) => r._id || r.id),
//           );
//           setFavorites(favIds);
//         }
//       } catch (err) {
//         console.error("Failed to fetch favorites:", err);
//       }
//     };

//     fetchFavorites();
//   }, [user]);

//   const handleHeartClick = useCallback(
//     async (
//       e: React.MouseEvent,
//       restaurantId: string,
//       restaurantName: string,
//     ) => {
//       e.preventDefault();
//       e.stopPropagation();

//       if (!user) return;

//       setFavorites((prev) => {
//         const isLiked = prev.has(restaurantId);
//         const newSet = new Set(prev);

//         if (isLiked) {
//           newSet.delete(restaurantId);
//         } else {
//           newSet.add(restaurantId);
//         }

//         return newSet;
//       });

//       try {
//         await fetch("/api/favorites/toggle", {
//           method: "POST",
//           headers: { "Content-Type": "application/json" },
//           body: JSON.stringify({
//             restaurantId,
//             userId:
//               (user as any).id || (user as any)._id || (user as any).userId,
//           }),
//         });
//       } catch (err) {
//         console.error("Favorite toggle error:", err);
//       }
//     },
//     [user],
//   );

//   const [filterState, setFilterState] = useState<FilterState>({
//     searchTerm: "",
//     selectedCuisines: [],
//     selectedCuisineIds: [],
//     selectedDays: [],
//     selectedDayValues: [],
//     selectedDining: [],
//     selectedMealTimes: [],
//     maxDistanceMiles: DEFAULT_MAP_DISTANCE_FILTER_SELECTION,
//     listSort: DEFAULT_RESTAURANT_LIST_SORT,
//   });

//   const [userOrigin, setUserOrigin] = useState<{ lat: number; lng: number }>(
//     () => ({
//       lat: DEFAULT_MAP_CENTER_LAT_LNG.lat,
//       lng: DEFAULT_MAP_CENTER_LAT_LNG.lng,
//     }),
//   );

//   /** True when `userLatLng` in sessionStorage is a saved device location (not default center). */
//   const [isUserLocationShared, setIsUserLocationShared] = useState(false);

//   const [uiState, setUIState] = useState<UIState>({
//     showFilters: false,
//     showMobileMenu: false,
//     showAllCuisines: false,
//     unlockModalRestaurant: null,
//   });

//   const [metaState, setMetaState] = useState<MetaState>({
//     areas: [],
//     areasLoading: true,
//     areasError: null,
//     cuisineTypes: [],
//     cuisineTypesLoading: true,
//     cuisineTypesError: null,
//     // categories: [],
//     // categoriesLoading: true,
//     // categoriesError: null
//   });

//   const [carouselVisibility, setCarouselVisibility] = useState<
//     Record<string, boolean>
//   >({
//     "available-everywhere": true,
//   });

//   // const [loadedCategories, setLoadedCategories] = useState<Set<string>>(new Set())
//   // const [clickedCategoryId, setClickedCategoryId] = useState<string | null>(null)

//   const debouncedSearchTerm = useDebounce(filterState.searchTerm, 500);
//   const [filtersHydrated, setFiltersHydrated] = useState(false);
//   const saveFilterState = useCallback(() => {
//     const filterData = {
//       searchTerm: filterState.searchTerm,
//       selectedCuisines: filterState.selectedCuisines,
//       selectedCuisineIds: filterState.selectedCuisineIds,
//       selectedDays: filterState.selectedDays,
//       selectedDayValues: filterState.selectedDayValues,
//       selectedDining: filterState.selectedDining,
//       selectedMealTimes: filterState.selectedMealTimes,
//       maxDistanceMiles: filterState.maxDistanceMiles,
//       listSort: filterState.listSort,
//     };
//     const existing = sessionStorage.getItem("restaurantFilters");
//     let merged: Record<string, unknown> = { ...filterData };
//     if (existing) {
//       try {
//         const prev = JSON.parse(existing) as Record<string, unknown>;
//         merged = {
//           ...prev,
//           ...filterData,
//         };
//       } catch {
//         /* keep filterData only */
//       }
//     }
//     sessionStorage.setItem("restaurantFilters", JSON.stringify(merged));
//   }, [filterState]);

//   const restoreFilterState = useCallback(() => {
//     try {
//       const savedFilters = sessionStorage.getItem("restaurantFilters");
//       if (savedFilters) {
//         const savedState = JSON.parse(savedFilters);
//         setFilterState({
//           searchTerm: savedState.searchTerm || "",
//           selectedCuisines: savedState.selectedCuisines || [],
//           selectedCuisineIds: savedState.selectedCuisineIds || [],
//           selectedDays: savedState.selectedDays || [],
//           selectedDayValues: savedState.selectedDayValues || [],
//           selectedDining: savedState.selectedDining || [],
//           selectedMealTimes: savedState.selectedMealTimes || [],
//           maxDistanceMiles: restoredMapMaxDistanceMiles(
//             savedState.maxDistanceMiles,
//           ),
//           listSort: isRestaurantListSort(savedState.listSort)
//             ? savedState.listSort
//             : DEFAULT_RESTAURANT_LIST_SORT,
//         });
//         setUIState((prev) => ({
//           ...prev,
//           showFilters: false,
//         }));
//       }
//     } catch (error) {
//       console.error("Failed to restore filter state:", error);
//     }
//   }, []);

//   const clearFilterState = useCallback(() => {
//     sessionStorage.removeItem("restaurantFilters");
//   }, []);

//   const restaurantsListFilters = useMemo<RestaurantsListFilters>(
//     () => ({
//       search: debouncedSearchTerm.trim(),
//       categoryId: filterState.selectedCuisineIds.join(","),
//       dineIn: filterState.selectedDining.includes("dine-in"),
//       dineOut: filterState.selectedDining.includes("takeaway"),
//       days: filterState.selectedDayValues.join(","),
//       mealTimes: filterState.selectedMealTimes.join(","),
//       maxDistanceMiles: filterState.maxDistanceMiles,
//       userLat: userOrigin.lat,
//       userLng: userOrigin.lng,
//       sortBy: filterState.listSort,
//     }),
//     [
//       debouncedSearchTerm,
//       filterState.selectedCuisineIds,
//       filterState.selectedDining,
//       filterState.selectedDayValues,
//       filterState.selectedMealTimes,
//       filterState.maxDistanceMiles,
//       filterState.listSort,
//       userOrigin.lat,
//       userOrigin.lng,
//     ],
//   );

//   const {
//     data: restaurantsListResponse,
//     error: restaurantsQueryError,
//     isFetching: isRestaurantsFetching,
//     isPending,
//   } = useQuery({
//     queryKey: [
//       ...RESTAURANTS_LIST_QUERY_KEY_ROOT,
//       restaurantsListFilters,
//     ] as const,
//     queryFn: ({ signal }) =>
//       fetchRestaurantsList(restaurantsListFilters, signal),
//     enabled: filtersHydrated,
//     placeholderData: keepPreviousData,
//   });

//   const apiRestaurants = restaurantsListResponse?.restaurants ?? [];

//   /** While a filtered request is in flight, narrow previous (`keepPreviousData`) rows on the client first. */
//   const restaurants = useMemo(() => {
//     if (isRestaurantsFetching && apiRestaurants.length > 0) {
//       return applyMapClientRestaurantFilters(
//         apiRestaurants,
//         restaurantsListFilters,
//       ) as Restaurant[];
//     }
//     return apiRestaurants;
//   }, [apiRestaurants, isRestaurantsFetching, restaurantsListFilters]);

//   const listErrorMessage =
//     restaurantsQueryError instanceof Error
//       ? restaurantsQueryError.message
//       : restaurantsQueryError
//         ? String(restaurantsQueryError)
//         : null;

//   const listLoadingInitial =
//     isPending || (isRestaurantsFetching && restaurants.length === 0);

//   useEffect(() => {
//     const readOrigin = () => {
//       try {
//         const raw = sessionStorage.getItem(USER_LAT_LNG_SESSION_KEY);
//         if (!raw) {
//           setIsUserLocationShared(false);
//           setUserOrigin({
//             lat: DEFAULT_MAP_CENTER_LAT_LNG.lat,
//             lng: DEFAULT_MAP_CENTER_LAT_LNG.lng,
//           });
//           return;
//         }
//         const parsed = JSON.parse(raw) as { lat?: unknown; lng?: unknown };
//         if (
//           typeof parsed.lat === "number" &&
//           typeof parsed.lng === "number" &&
//           Number.isFinite(parsed.lat) &&
//           Number.isFinite(parsed.lng)
//         ) {
//           setIsUserLocationShared(true);
//           setUserOrigin({ lat: parsed.lat, lng: parsed.lng });
//         } else {
//           setIsUserLocationShared(false);
//           setUserOrigin({
//             lat: DEFAULT_MAP_CENTER_LAT_LNG.lat,
//             lng: DEFAULT_MAP_CENTER_LAT_LNG.lng,
//           });
//         }
//       } catch {
//         setIsUserLocationShared(false);
//         setUserOrigin({
//           lat: DEFAULT_MAP_CENTER_LAT_LNG.lat,
//           lng: DEFAULT_MAP_CENTER_LAT_LNG.lng,
//         });
//       }
//     };

//     readOrigin();
//     window.addEventListener(USER_LOCATION_STORAGE_EVENT, readOrigin);
//     return () =>
//       window.removeEventListener(USER_LOCATION_STORAGE_EVENT, readOrigin);
//   }, []);

//   useEffect(() => {
//     restoreFilterState();
//     setFiltersHydrated(true);
//   }, [restoreFilterState]);

//   const handleSearchChange = useCallback(
//     (e: React.ChangeEvent<HTMLInputElement>) => {
//       setFilterState((prev) => ({ ...prev, searchTerm: e.target.value }));
//       clearScrollPosition();
//       clearFilterState();
//     },
//     [clearScrollPosition, clearFilterState],
//   );

//   useEffect(() => {
//     const fetchMetadata = async () => {
//       try {
//         const [areasResponse, cuisinesResponse] = await Promise.all([
//           fetch("/api/areas", { next: { revalidate: 300 } }),
//           fetch("/api/admin/categories?dropdown=true", {
//             next: { revalidate: 300 },
//           }),
//           // fetch("/api/categories", { next: { revalidate: 60 } })
//         ]);

//         if (areasResponse.ok) {
//           const areasData = await areasResponse.json();
//           if (areasData.success && areasData.areas) {
//             const transformedAreas = areasData.areas
//               .filter((area: any) => !area.hideRestaurant)
//               .map((area: any) => ({
//                 value: area._id,
//                 label: area.name,
//               }));

//             setMetaState((prev) => ({
//               ...prev,
//               areas: transformedAreas,
//               areasLoading: false,
//             }));
//           } else {
//             throw new Error(areasData.message || "Failed to fetch areas");
//           }
//         } else {
//           setMetaState((prev) => ({
//             ...prev,
//             areasError: "Failed to fetch areas",
//             areasLoading: false,
//           }));
//         }

//         if (cuisinesResponse.ok) {
//           const cuisinesData = await cuisinesResponse.json();
//           if (cuisinesData.success && Array.isArray(cuisinesData.categories)) {
//             const transformedCategories = cuisinesData.categories
//               .filter((cat: { isActive: boolean }) => cat.isActive)
//               .map(
//                 (category: { _id: string; name: string; image?: string }) => ({
//                   value: category._id,
//                   label: category.name,
//                   image: category.image || undefined,
//                 }),
//               );
//             // .sort((a: { label: string }, b: { label: string }) =>
//             //   a.label.localeCompare(b.label)
//             // )

//             setMetaState((prev) => ({
//               ...prev,
//               cuisineTypes: transformedCategories,
//               cuisineTypesLoading: false,
//             }));
//           } else {
//             throw new Error(cuisinesData.message || "Failed to fetch cuisines");
//           }
//         } else {
//           setMetaState((prev) => ({
//             ...prev,
//             cuisineTypesError: "Failed to fetch cuisines",
//             cuisineTypesLoading: false,
//           }));
//         }

//         // if (categoriesResponse.ok) {
//         //   const categoriesData = await categoriesResponse.json()
//         //   if (categoriesData.success && Array.isArray(categoriesData.categories)) {
//         //     const transformedCategories = categoriesData.categories
//         //       .map((category: any) => {
//         //         const restaurantAreas = new Set<string>()
//         //         if (category.restaurants && Array.isArray(category.restaurants)) {
//         //           category.restaurants.forEach((restaurant: any) => {
//         //             const areas = Array.isArray(restaurant.area) ? restaurant.area : [restaurant.area]
//         //             areas.forEach((areaId: any) => {
//         //               if (areaId) restaurantAreas.add(areaId.toString())
//         //             })
//         //           })
//         //         }
//         //         const isGlobal = restaurantAreas.size >= 3 || category.restaurantCount >= 10

//         //         return {
//         //           _id: category._id,
//         //           id: category._id.toString(),
//         //           name: category.name,
//         //           priority: category.priority ?? 999,
//         //           restaurantCount: category.restaurantCount || 0,
//         //           offersCount: category.offersCount || 0,
//         //           isGlobal
//         //         }
//         //       })
//         //       .filter((cat: any) => cat.offersCount > 0)
//         //       .sort((a: any, b: any) => {
//         //         const priorityA = a.priority ?? 999
//         //         const priorityB = b.priority ?? 999
//         //         if (priorityA !== priorityB) {
//         //           return priorityA - priorityB
//         //         }
//         //         if (b.offersCount !== a.offersCount) {
//         //           return b.offersCount - a.offersCount
//         //         }
//         //         return a.name.localeCompare(b.name)
//         //       })

//         //     setMetaState(prev => ({
//         //       ...prev,
//         //       categories: transformedCategories,
//         //       categoriesLoading: false
//         //     }))

//         //     const initialCategories = transformedCategories.slice(0, 5).map((cat: any) => cat.id)
//         //     setLoadedCategories(new Set(initialCategories))
//         //   } else {
//         //     throw new Error(categoriesData.message || "Failed to fetch categories")
//         //   }
//         // } else {
//         //   setMetaState(prev => ({
//         //     ...prev,
//         //     categoriesError: "Failed to fetch categories",
//         //     categoriesLoading: false
//         //   }))
//         // }
//       } catch (error) {
//         const errorMessage =
//           error instanceof Error ? error.message : String(error);
//         setMetaState((prev) => ({
//           ...prev,
//           areasError: errorMessage,
//           cuisineTypesError: errorMessage,
//           categoriesError: errorMessage,
//           areasLoading: false,
//           cuisineTypesLoading: false,
//           // categoriesLoading: false
//         }));
//       }
//     };

//     fetchMetadata();
//   }, []);

//   const toggleCuisine = useCallback(
//     (cuisineId: string, cuisineLabel: string) => {
//       const isAdding = !filterState.selectedCuisineIds.includes(cuisineId);

//       const newSelectedCuisineIds = isAdding
//         ? [...filterState.selectedCuisineIds, cuisineId]
//         : filterState.selectedCuisineIds.filter((id) => id !== cuisineId);
//       const newSelectedCuisines = isAdding
//         ? [...filterState.selectedCuisines, cuisineLabel]
//         : filterState.selectedCuisines.filter(
//             (label) => label !== cuisineLabel,
//           );

//       setFilterState((prev) => ({
//         ...prev,
//         selectedCuisineIds: newSelectedCuisineIds,
//         selectedCuisines: newSelectedCuisines,
//       }));
//     },
//     [filterState.selectedCuisineIds, filterState.selectedCuisines],
//   );

//   const toggleDay = useCallback((dayValue: string, dayLabel: string) => {
//     setFilterState((prev) => ({
//       ...prev,
//       selectedDayValues: prev.selectedDayValues.includes(dayValue)
//         ? prev.selectedDayValues.filter((v) => v !== dayValue)
//         : [...prev.selectedDayValues, dayValue],
//       selectedDays: prev.selectedDays.includes(dayLabel)
//         ? prev.selectedDays.filter((l) => l !== dayLabel)
//         : [...prev.selectedDays, dayLabel],
//     }));
//   }, []);

//   const toggleDining = useCallback((option: string) => {
//     setFilterState((prev) => ({
//       ...prev,
//       selectedDining: prev.selectedDining.includes(option)
//         ? prev.selectedDining.filter((o) => o !== option)
//         : [...prev.selectedDining, option],
//     }));
//   }, []);

//   const toggleMealTime = useCallback((mealTime: string) => {
//     setFilterState((prev) => ({
//       ...prev,
//       selectedMealTimes: prev.selectedMealTimes.includes(mealTime)
//         ? prev.selectedMealTimes.filter((m) => m !== mealTime)
//         : [...prev.selectedMealTimes, mealTime],
//     }));
//   }, []);

//   const setMaxDistanceMiles = useCallback(
//     (value: RestaurantDistanceFilterSelection) => {
//       setFilterState((prev) => ({ ...prev, maxDistanceMiles: value }));
//     },
//     [],
//   );

//   const getAreaNames = useCallback(
//     (areaData: string | string[], areasList: AreaOption[]) => {
//       const areaIds = Array.isArray(areaData) ? areaData : [areaData];
//       const names = areaIds
//         .map((areaId) => {
//           const area = areasList.find((a) => a.value === areaId);
//           return area ? area.label : null;
//         })
//         .filter(Boolean);
//       return names.length > 0 ? names.join(", ") : "Location not available";
//     },
//     [],
//   );

//   const handleRestaurantNavigate = useCallback(
//     async (restaurantPathSegment: string, offerId?: string) => {
//       if (authLoading) return;

//       const returnPath =
//         offerId != null && offerId !== ""
//           ? `/restaurant/${restaurantPathSegment}?offerId=${encodeURIComponent(offerId)}`
//           : `/restaurant/${restaurantPathSegment}`;

//       if (!user || !isAuthenticated) {
//         router.push(`/sign-up?returnTo=${encodeURIComponent(returnPath)}`);
//         return;
//       }

//       // Check if the user is a normal user without an active subscription
//       if (
//         user &&
//         user.role === "user" &&
//         ((user.subscriptionStatus === "inactive" && !user.isTrialing) ||
//           user.subscriptionStatus === "cancelled")
//       ) {
//         try {
//           const response = await fetch("/api/payment/create-checkout-session", {
//             method: "POST",
//             headers: { "Content-Type": "application/json" },
//             body: JSON.stringify({ email: user.email }),
//           });
//           const { url } = await response.json();
//           if (response.ok && url) {
//             sessionStorage.setItem("redirectUrl", returnPath);
//             window.location.replace(url);
//           } else {
//             toast.error("Failed to initiate checkout");
//           }
//         } catch (error) {
//           console.error("Stripe Checkout error:", error);
//           toast.error("Failed to redirect to payment.");
//         }
//         return;
//       }

//       saveScrollPosition({
//         currentPage: 1,
//         totalItems: restaurants.length,
//       });
//       saveFilterState();
//       router.push(returnPath);
//     },
//     [
//       saveScrollPosition,
//       saveFilterState,
//       restaurants.length,
//       router,
//       user,
//       isAuthenticated,
//       authLoading,
//     ],
//   );

//   const visibleRestaurants = useMemo(() => {
//     return restaurants.filter(
//       (restaurant) => (restaurant.offers?.length ?? 0) > 0,
//     );
//   }, [restaurants]);

//   const mapRestaurantMarkers = useMemo(
//     () =>
//       visibleRestaurants
//         .filter(
//           (restaurant) =>
//             typeof restaurant.lat === "number" &&
//             Number.isFinite(restaurant.lat) &&
//             typeof restaurant.lng === "number" &&
//             Number.isFinite(restaurant.lng),
//         )
//         .map((restaurant) => ({
//           id: restaurant.id,
//           slug: restaurant.slug?.trim() ? restaurant.slug : restaurant.id,
//           name: restaurant.name,
//           lat: restaurant.lat as number,
//           lng: restaurant.lng as number,
//           distanceMiles: restaurant.distanceMiles,
//           imageUrl: restaurant.imageUrl || "/placeholder.svg",
//           offerSummary:
//             restaurant.offers?.[0]?.title?.trim() ||
//             (restaurant.dealsCount > 0
//               ? `${restaurant.dealsCount} active deals`
//               : "Special offers"),
//           firstOfferId: restaurant.offers?.[0]?.id,
//         })),
//     [visibleRestaurants],
//   );

//   const hasFilters = useMemo(() => {
//     return !!(
//       filterState.selectedCuisineIds.length > 0 ||
//       filterState.selectedDining.length > 0 ||
//       filterState.selectedDayValues.length > 0 ||
//       filterState.selectedMealTimes.length > 0 ||
//       filterState.maxDistanceMiles !==
//         DEFAULT_MAP_DISTANCE_FILTER_SELECTION ||
//       debouncedSearchTerm
//     );
//   }, [
//     filterState.selectedCuisineIds.length,
//     filterState.selectedDining.length,
//     filterState.selectedDayValues.length,
//     filterState.selectedMealTimes.length,
//     filterState.maxDistanceMiles,
//     debouncedSearchTerm,
//   ]);

//   const sectionTitle = useMemo(() => {
//     if (filterState.selectedCuisines.length > 0) {
//       return filterState.selectedCuisines.join(", ");
//     }
//     return "All Restaurants";
//   }, [filterState.selectedCuisines]);

//   // Determine if carousels should be shown
//   const shouldShowCarousels = useMemo(() => {
//     // Hide carousels if there's an active search
//     if (debouncedSearchTerm.trim()) {
//       return false;
//     }

//     // Hide carousels if any categories are selected
//     if (filterState.selectedCuisineIds.length > 0) {
//       return false;
//     }

//     return true;
//   }, [debouncedSearchTerm, filterState.selectedCuisineIds]);

//   // const handleUnlockClick = useCallback((restaurant: Restaurant) => {
//   //   setUIState(prev => ({ ...prev, unlockModalRestaurant: restaurant }))
//   // }, [])

//   // const sortedCategories = useMemo(() => {
//   //   if (metaState.categoriesLoading) return []

//   //   // Get all categories from metaState.categories
//   //   const categoriesFromMeta = [...metaState.categories]

//   //   // Get clicked categories that might not be in metaState.categories
//   //   const clickedCategoriesNotInMeta = filterState.selectedCuisineIds
//   //     .filter(cuisineId => {
//   //       // Check if this cuisine is already in metaState.categories
//   //       const existsInMeta = categoriesFromMeta.some(cat => cat.id === cuisineId)
//   //       if (existsInMeta) return false

//   //       // Check if it's in loadedCategories (user clicked it)
//   //       if (!loadedCategories.has(cuisineId)) return false

//   //       // Find the cuisine name from cuisineTypes
//   //       const cuisine = metaState.cuisineTypes.find(c => c.value === cuisineId)
//   //       return !!cuisine
//   //     })
//   //     .map(cuisineId => {
//   //       const cuisine = metaState.cuisineTypes.find(c => c.value === cuisineId)
//   //       if (!cuisine) return null
//   //       return {
//   //         _id: cuisineId,
//   //         id: cuisineId,
//   //         name: cuisine.label,
//   //         priority: 999,
//   //         restaurantCount: 0,
//   //         offersCount: 0,
//   //         isGlobal: true // Assume global for clicked categories
//   //       }
//   //     })
//   //     .filter(Boolean) as typeof categoriesFromMeta

//   //   // Combine both lists
//   //   const allCategories = [...categoriesFromMeta, ...clickedCategoriesNotInMeta]

//   //   return allCategories
//   //     .filter((category) => {
//   //       if (category.isGlobal) return true
//   //       return filterState.selectedLocationId && filterState.selectedLocationId !== 'all'
//   //     })
//   //     .filter((category) => {
//   //       return loadedCategories.has(category.id)
//   //     })
//   //     .sort((a: any, b: any) => {
//   //       if (clickedCategoryId === a.id && clickedCategoryId !== b.id) return -1
//   //       if (clickedCategoryId === b.id && clickedCategoryId !== a.id) return 1

//   //       const priorityA = a.priority ?? 999
//   //       const priorityB = b.priority ?? 999
//   //       if (priorityA !== priorityB) {
//   //         return priorityA - priorityB
//   //       }
//   //       if (b.offersCount !== a.offersCount) {
//   //         return b.offersCount - a.offersCount
//   //       }
//   //       return a.name.localeCompare(b.name)
//   //     })
//   // }, [metaState.categories, metaState.categoriesLoading, metaState.cuisineTypes, filterState.selectedLocationId, filterState.selectedCuisineIds, loadedCategories, clickedCategoryId])

//   // const hasFilters = useMemo(() => {
//   //   return !!(
//   //     filterState.selectedLocationId ||
//   //     filterState.selectedCuisineIds.length > 0 ||
//   //     filterState.selectedDining.length > 0 ||
//   //     filterState.selectedDayValues.length > 0 ||
//   //     filterState.selectedMealTimes.length > 0 ||
//   //     debouncedSearchTerm
//   //   )
//   // }, [
//   //   filterState.selectedLocationId,
//   //   filterState.selectedCuisineIds.length,
//   //   filterState.selectedDining.length,
//   //   filterState.selectedDayValues.length,
//   //   filterState.selectedMealTimes.length,
//   //   debouncedSearchTerm
//   // ])

//   // const otherCategoriesHaveData = useMemo(() => {
//   //   return Object.keys(carouselVisibility).some(key =>
//   //     key !== 'available-everywhere' &&
//   //     carouselVisibility[key] === true
//   //   )
//   // }, [carouselVisibility])

//   // const selectedArea = useMemo(() => {
//   //   return metaState.areas.find(area => area.value === filterState.selectedLocationId)
//   // }, [metaState.areas, filterState.selectedLocationId])
//   function buildFiltersPanel(compact: boolean) {
//     const sectionLabel = cn(
//       "font-semibold text-foreground",
//       compact ? "mb-1.5 block text-xs" : "mb-2 block text-sm",
//     );

//     return (
//       <div className={cn(compact ? "space-y-2" : "space-y-4 md:space-y-6")}>
//         {(filterState.selectedMealTimes.length > 0 ||
//           filterState.selectedCuisines.length > 0 ||
//           filterState.selectedDays.length > 0 ||
//           filterState.selectedDining.length > 0 ||
//           filterState.maxDistanceMiles !==
//             DEFAULT_MAP_DISTANCE_FILTER_SELECTION) && (
//           <div
//             className={cn(
//               "flex flex-wrap items-center gap-2",
//               compact ? "gap-1.5 pt-1" : "pt-2",
//             )}
//           >
//             {filterState.selectedMealTimes.map((mealTime) => (
//               <Badge
//                 key={mealTime}
//                 variant="secondary"
//                 className={cn(
//                   "bg-primary/10 text-primary border-primary/20",
//                   compact && "max-w-[11rem] truncate py-0 text-[10px]",
//                 )}
//               >
//                 {mealTime}
//               </Badge>
//             ))}
//             {filterState.selectedCuisines.map((cuisine) => (
//               <Badge
//                 key={cuisine}
//                 variant="secondary"
//                 className={cn(
//                   "bg-primary/10 text-primary border-primary/20",
//                   compact && "max-w-[9rem] truncate py-0 text-[10px]",
//                 )}
//               >
//                 {cuisine}
//               </Badge>
//             ))}
//             {filterState.selectedDays.map((day) => (
//               <Badge
//                 key={day}
//                 variant="secondary"
//                 className="bg-primary/10 text-primary border-primary/20"
//               >
//                 {day}
//               </Badge>
//             ))}
//             {filterState.selectedDining.map((dining) => (
//               <Badge
//                 key={dining}
//                 variant="secondary"
//                 className="bg-primary/10 text-primary border-primary/20"
//               >
//                 {dining === "dine-in" ? "Dine In" : "Takeaway"}
//               </Badge>
//             ))}
//             {filterState.maxDistanceMiles !==
//               RESTAURANT_DISTANCE_FILTER_ALL && (
//               <Badge
//                 variant="secondary"
//                 className="bg-primary/10 text-primary border-primary/20"
//               >
//                 Within {filterState.maxDistanceMiles} mi
//               </Badge>
//             )}
//           </div>
//         )}

//         <div
//           className={cn(
//             compact ? "space-y-3 pb-1 pt-2" : "space-y-4 pb-4 pt-4 md:pt-5",
//           )}
//         >
//           <div>
//             <span className={sectionLabel}>Days Available</span>
//             <div className={cn("flex flex-wrap gap-2", compact && "gap-1.5")}>
//               {DAYS_AVAILABLE.map((day) => (
//                 <Button
//                   key={day.value}
//                   type="button"
//                   variant={
//                     filterState.selectedDayValues.includes(day.value)
//                       ? "default"
//                       : "outline"
//                   }
//                   size="sm"
//                   onClick={() => toggleDay(day.value, day.label)}
//                   className={cn(
//                     filterState.selectedDayValues.includes(day.value)
//                       ? "bg-primary hover:bg-primary/90 text-white rounded-2xl"
//                       : "rounded-2xl",
//                     compact && "h-8 px-2.5 text-xs",
//                   )}
//                 >
//                   {day.label}
//                 </Button>
//               ))}
//             </div>
//           </div>

//           <div>
//             <span className={sectionLabel}>Dine In or Out</span>
//             <div className={cn("grid grid-cols-2 gap-2", compact && "gap-1.5")}>
//               <Button
//                 type="button"
//                 variant={
//                   filterState.selectedDining.includes("dine-in")
//                     ? "default"
//                     : "outline"
//                 }
//                 onClick={() => toggleDining("dine-in")}
//                 className={cn(
//                   filterState.selectedDining.includes("dine-in")
//                     ? "rounded-2xl bg-primary text-white hover:bg-primary/90"
//                     : "rounded-2xl",
//                   compact && "h-9 text-xs",
//                 )}
//               >
//                 Dine In
//               </Button>
//               <Button
//                 type="button"
//                 variant={
//                   filterState.selectedDining.includes("takeaway")
//                     ? "default"
//                     : "outline"
//                 }
//                 onClick={() => toggleDining("takeaway")}
//                 className={cn(
//                   filterState.selectedDining.includes("takeaway")
//                     ? "rounded-2xl bg-primary text-white hover:bg-primary/90"
//                     : "rounded-2xl ",
//                   compact && "h-9 text-xs",
//                 )}
//               >
//                 Takeaway
//               </Button>
//             </div>
//           </div>

//           <div>
//             <span className={sectionLabel}>Meal Time</span>
//             <div className={cn("flex flex-col gap-2", compact && "gap-1.5")}>
//               {MEAL_TIMES.map((mealTime) => (
//                 <Button
//                   key={mealTime}
//                   type="button"
//                   variant={
//                     filterState.selectedMealTimes.includes(mealTime)
//                       ? "default"
//                       : "outline"
//                   }
//                   size="sm"
//                   onClick={() => toggleMealTime(mealTime)}
//                   className={cn(
//                     filterState.selectedMealTimes.includes(mealTime)
//                       ? "rounded-2xl bg-primary text-white hover:bg-primary/90"
//                       : "rounded-2xl",
//                     compact
//                       ? "h-auto justify-start py-1.5 text-left text-[11px] leading-snug"
//                       : "",
//                   )}
//                 >
//                   {mealTime}
//                 </Button>
//               ))}
//             </div>
//           </div>

//           <div>
//             <span className={sectionLabel}>Distance from you</span>
//             {!compact && (
//               <p className="text-muted-foreground mb-2 text-xs">
//                 Uses your shared location on the map when available; otherwise
//                 the default map area ({DEFAULT_MAP_LOCATION_LABEL}).
//               </p>
//             )}
//             <div className={cn("flex flex-wrap gap-2", compact && "gap-1.5")}>
//               <Button
//                 type="button"
//                 variant={
//                   filterState.maxDistanceMiles === RESTAURANT_DISTANCE_FILTER_ALL
//                     ? "default"
//                     : "outline"
//                 }
//                 size="sm"
//                 onClick={() =>
//                   setMaxDistanceMiles(RESTAURANT_DISTANCE_FILTER_ALL)
//                 }
//                 className={cn(
//                   filterState.maxDistanceMiles === RESTAURANT_DISTANCE_FILTER_ALL
//                     ? "rounded-2xl bg-primary text-white hover:bg-primary/90"
//                     : "rounded-2xl",
//                   compact && "h-8 min-w-[2.75rem] px-2 text-xs",
//                 )}
//               >
//                 All
//               </Button>
//               {RESTAURANT_DISTANCE_OPTIONS_MILES.map((miles) => (
//                 <Button
//                   key={miles}
//                   type="button"
//                   variant={
//                     filterState.maxDistanceMiles === miles
//                       ? "default"
//                       : "outline"
//                   }
//                   size="sm"
//                   onClick={() => setMaxDistanceMiles(miles)}
//                   className={cn(
//                     filterState.maxDistanceMiles === miles
//                       ? "rounded-2xl bg-primary text-white hover:bg-primary/90"
//                       : "rounded-2xl",
//                     compact && "h-8 min-w-[2.75rem] px-2 text-xs",
//                   )}
//                 >
//                   {miles} mi
//                 </Button>
//               ))}
//             </div>
//           </div>

//           <div className={cn("flex gap-2", compact ? "pt-1" : "pt-2")}>
//             <Button
//               type="button"
//               onClick={() => {
//                 setUIState((prev) => ({ ...prev, showFilters: false }));
//                 clearScrollPosition();
//                 saveFilterState();
//               }}
//               className={cn(
//                 "flex-1 rounded-2xl bg-primary text-white hover:bg-primary/90",
//                 compact ? "h-9 text-sm" : "",
//               )}
//             >
//               Apply Filters
//             </Button>
//             <Button
//               type="button"
//               variant="outline"
//               onClick={() => {
//                 setFilterState({
//                   searchTerm: "",
//                   selectedCuisines: [],
//                   selectedCuisineIds: [],
//                   selectedDays: [],
//                   selectedDayValues: [],
//                   selectedDining: [],
//                   selectedMealTimes: [],
//                   maxDistanceMiles: DEFAULT_MAP_DISTANCE_FILTER_SELECTION,
//                   listSort: DEFAULT_RESTAURANT_LIST_SORT,
//                 });
//                 clearScrollPosition();
//                 clearFilterState();
//               }}
//               className={cn("flex-1 rounded-2xl", compact ? "h-9 text-sm" : "")}
//             >
//               Reset
//             </Button>
//             {!compact && (
//               <Button
//                 type="button"
//                 variant="ghost"
//                 size="icon"
//                 onClick={() =>
//                   setUIState((prev) => ({ ...prev, showFilters: false }))
//                 }
//                 className="flex-shrink-0"
//               >
//                 ✕
//               </Button>
//             )}
//           </div>
//         </div>
//       </div>
//     );
//   }

//   const renderPostMapContent = () => (
//     <>
//       {shouldShowCarousels && (
//         <div className="bg-[#FFFBF7] pb-6 md:block hidden" id="restaurant-list">
//           <AuthCarouselList
//             getAreaNames={getAreaNames}
//             areas={metaState.areas}
//             onNavigate={handleRestaurantNavigate}
//             favorites={favorites}
//             onHeartClick={handleHeartClick}
//             searchTerm={debouncedSearchTerm}
//             selectedCuisineIds={filterState.selectedCuisineIds}
//             selectedDining={filterState.selectedDining}
//             selectedDayValues={filterState.selectedDayValues}
//             selectedMealTimes={filterState.selectedMealTimes}
//           />
//         </div>
//       )}

//       <section className="px-4 py-8">
//         <h2 className="text-2xl font-bold text-gray-900 mb-4">
//           {sectionTitle}
//         </h2>
//         <div className="flex flex-col gap-4">
//           {listErrorMessage && (
//             <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
//               {listErrorMessage}
//             </div>
//           )}
//           {listLoadingInitial &&
//             !listErrorMessage &&
//             restaurants.length === 0 && (
//               <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
//                 {[1, 2, 3, 4, 5, 6].map((i) => (
//                   <RestaurantCardSkeleton key={i} />
//                 ))}
//               </div>
//             )}
//           {!listLoadingInitial && visibleRestaurants.length > 0 && (
//             visibleRestaurants.length >= MAP_LIST_VIRTUAL_THRESHOLD ? (
//               <MapRestaurantsVirtualList
//                 restaurants={visibleRestaurants}
//                 favorites={favorites}
//                 favoritesLoading={favoritesLoading}
//                 onNavigate={(segment) => {
//                   void handleRestaurantNavigate(segment);
//                 }}
//                 onHeartClick={handleHeartClick}
//               />
//             ) : (
//               <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
//                 {visibleRestaurants.map((restaurant) => {
//             const offers =
//               restaurant.offers?.map((offer) => ({
//                 discount: offer.title,
//                 unlimited: !offer.totalCodes,
//                 remainingCount: offer.totalCodes
//                   ? offer.totalCodes - (offer.codesRedeemed || 0)
//                   : undefined,
//               })) || [];
//             const heroOffer = offers[0];

//             return (
//               <div
//                 key={restaurant.id}
//                 onClick={() =>
//                   handleRestaurantNavigate(
//                     restaurant.slug?.trim() || restaurant.id,
//                   )
//                 }
//                 className="w-full"
//               >
//                 <div className="w-full">
//                   <div className="bg-white rounded-lg shadow-sm hover:shadow-md transition-shadow overflow-hidden border border-gray-100 cursor-pointer">
//                     <div className="relative h-[130px] w-full overflow-hidden">
//                       <Image
//                         src={restaurant.imageUrl || "/placeholder.svg"}
//                         alt={restaurant.name}
//                         fill
//                         className="object-cover"
//                         loading="lazy"
//                         quality={75}
//                         sizes="(max-width: 768px) 100vw, (max-width: 1024px) 50vw, 33vw"
//                       />

//                       <div className="absolute top-2 left-0 flex items-stretch">
//                         <div className="bg-[#eb221c] text-white font-semibold text-xs px-2 py-1">
//                           {/* {offers[0].discount} */}
//                           {heroOffer?.discount}
//                         </div>
//                         {/* {!offers[0].unlimited && offers[0].remainingCount && offers[0].remainingCount > 0 && (
//                             <div className="bg-white text-[#eb221c] font-medium text-xs px-2 py-1">
//                               {offers[0].remainingCount} left!
//                             </div>
//                           )} */}
//                         {!heroOffer?.unlimited &&
//                           (heroOffer?.remainingCount &&
//                           heroOffer.remainingCount > 0 ? (
//                             <div className="bg-white text-[#eb221c] font-medium text-xs px-2 py-1">
//                               {heroOffer.remainingCount} left!
//                             </div>
//                           ) : (
//                             <div className="bg-white text-gray-500 font-medium text-xs px-2 py-1">
//                               More coming soon
//                             </div>
//                           ))}
//                       </div>
//                     </div>

//                     <div className="p-3 space-y-1.5 relative">
//                       <div className="flex items-start justify-between">
//                         <h3 className="font-semibold text-gray-900 text-sm line-clamp-1 flex-1 pr-2">
//                           {restaurant.name}
//                         </h3>
//                         {/* Line ~1119 ke aas paas - Update heart button */}
//                         <button
//                           className={`transition-colors flex-shrink-0 ${
//                             favorites.has(restaurant.id)
//                               ? "text-[#eb221c]"
//                               : "text-gray-300 hover:text-[#eb221c]"
//                           }`}
//                           onClick={(e) => {
//                             e.preventDefault();
//                             handleHeartClick(e, restaurant.id, restaurant.name);
//                           }}
//                           disabled={favoritesLoading.has(restaurant.id)} // ✅ Disable during loading
//                           aria-label={
//                             favorites.has(restaurant.id)
//                               ? "Remove from favourites"
//                               : "Add to favourites"
//                           }
//                         >
//                           {favoritesLoading.has(restaurant.id) ? (
//                             // ✅ Loading spinner
//                             <svg
//                               className="animate-spin h-4 w-4 text-[#eb221c]"
//                               xmlns="http://www.w3.org/2000/svg"
//                               fill="none"
//                               viewBox="0 0 24 24"
//                             >
//                               <circle
//                                 className="opacity-25"
//                                 cx="12"
//                                 cy="12"
//                                 r="10"
//                                 stroke="currentColor"
//                                 strokeWidth="4"
//                               />
//                               <path
//                                 className="opacity-75"
//                                 fill="currentColor"
//                                 d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
//                               />
//                             </svg>
//                           ) : (
//                             <Heart
//                               className={`h-4 w-4 ${
//                                 favorites.has(restaurant.id)
//                                   ? "fill-[#eb221c]"
//                                   : ""
//                               }`}
//                             />
//                           )}
//                         </button>
//                       </div>

//                       <p className="text-gray-500 text-xs flex items-center gap-1">
//                         <span className="inline-block w-3 h-3 text-gray-400">
//                           <svg
//                             viewBox="0 0 24 24"
//                             fill="none"
//                             stroke="currentColor"
//                             strokeWidth="2"
//                           >
//                             <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" />
//                             <circle cx="12" cy="10" r="3" />
//                           </svg>
//                         </span>
//                         {restaurant.city}
//                         <span className="text-gray-400">·</span>
//                         {restaurant.zipCode}
//                       </p>

//                       {/* <div className="overflow-x-auto scrollbar-hide -mx-3 px-3">
//                           <div className="flex items-center gap-1.5">
//                             {offers.map((offer, index) => (

//                               <div
//                                 key={index}
//                                 className="flex-shrink-0 flex items-center gap-1 bg-gray-50 border border-gray-200 rounded px-2 py-1"
//                               >
//                                 <Tag className="h-2.5 w-2.5 text-[#eb221c]" />
//                                 <span className="text-[10px] font-medium text-gray-700 whitespace-nowrap">{offer.discount}</span>
//                                 {!offer.unlimited && offer.remainingCount && offer.remainingCount > 0 && (
//                                   <span className="text-[10px] text-gray-400 whitespace-nowrap">
//                                     {offer.remainingCount} left
//                                   </span>
//                                 )}
//                               </div>
//                             ))}
//                           </div>
//                         </div> */}
//                       <div className="overflow-x-auto scrollbar-hide -mx-3 px-3">
//                         <div className="flex items-center gap-1.5">
//                           {offers.map((offer, index) => {
//                             const isComingSoon =
//                               !offer.unlimited &&
//                               (typeof offer.remainingCount !== "number" ||
//                                 offer.remainingCount <= 0);

//                             return (
//                               <div
//                                 key={index}
//                                 className="flex-shrink-0 flex items-center gap-1 bg-gray-50 border border-gray-200 rounded px-2 py-1"
//                               >
//                                 <Tag className="h-2.5 w-2.5 text-[#eb221c]" />
//                                 <span className="text-[10px] font-medium text-gray-700 whitespace-nowrap">
//                                   {offer.discount}
//                                 </span>
//                                 {!offer.unlimited &&
//                                   (offer.remainingCount &&
//                                   offer.remainingCount > 0 ? (
//                                     <span className="text-[10px] text-gray-400 whitespace-nowrap">
//                                       {offer.remainingCount} left
//                                     </span>
//                                   ) : (
//                                     <span className="text-[10px] text-orange-500 whitespace-nowrap">
//                                       More coming soon
//                                     </span>
//                                   ))}
//                               </div>
//                             );
//                           })}
//                         </div>
//                       </div>
//                     </div>
//                   </div>
//                 </div>
//               </div>
//             );
//                 })}
//               </div>
//             )
//           )}
//           {!listLoadingInitial &&
//             !listErrorMessage &&
//             hasFilters &&
//             visibleRestaurants.length === 0 && (
//               <div className="w-full">
//                 <div className="rounded-2xl border border-dashed border-[#DC3545]/30 bg-white p-6 text-center shadow-sm">
//                   <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-[#DC3545]/10 text-[#DC3545]">
//                     <Search className="h-6 w-6" />
//                   </div>
//                   <h3 className="text-lg font-semibold text-gray-900">
//                     No matches found
//                   </h3>
//                   <p className="mt-1 text-sm text-gray-600">
//                     Try changing your search or clearing a filter.
//                   </p>
//                   <div className="mt-4 flex justify-center">
//                     <Button
//                       variant="outline"
//                       onClick={() => {
//                         setFilterState({
//                           searchTerm: "",
//                           selectedCuisines: [],
//                           selectedCuisineIds: [],
//                           selectedDays: [],
//                           selectedDayValues: [],
//                           selectedDining: [],
//                           selectedMealTimes: [],
//                           maxDistanceMiles:
//                             DEFAULT_MAP_DISTANCE_FILTER_SELECTION,
//                           listSort: DEFAULT_RESTAURANT_LIST_SORT,
//                         });
//                         clearScrollPosition();
//                         clearFilterState();
//                       }}
//                       className="rounded-full"
//                     >
//                       Clear filters
//                     </Button>
//                   </div>
//                 </div>
//               </div>
//             )}
//         </div>
//       </section>
//     </>
//   );

//   return (
//     <>
//       <main className="min-h-screen bg-[#FFFBF7] pb-20 max-md:min-h-[100dvh] max-md:pb-0">
//         <section className="z-30 border-b border-gray-100 bg-white py-8 md:sticky md:top-16 max-md:fixed max-md:top-0 max-md:left-0 max-md:right-0 max-md:z-[55] max-md:border-0 max-md:bg-transparent max-md:py-3 max-md:shadow-none max-md:pt-[max(0.75rem,env(safe-area-inset-top))]">
//           <div className="max-md:pointer-events-none">
//             <div className="container mx-auto px-4 max-md:pointer-events-auto">
//               <div className="mx-auto max-w-2xl space-y-4 max-md:max-w-none max-md:space-y-2">
//                 <div className="flex flex-wrap items-center gap-3 max-md:flex-col max-md:items-stretch">
//                   <div className="relative min-w-[200px] w-full flex-1 max-md:min-w-0">
//                     <Search className="absolute left-4 top-1/2 transform -translate-y-1/2 text-[#DC3545] w-5 h-5" />
//                     <Input
//                       type="text"
//                       placeholder="Search restaurant/food type"
//                       value={filterState.searchTerm}
//                       onChange={handleSearchChange}
//                       className="w-full pl-10 pr-4 py-6 text-base border-gray-200 rounded-xl focus:ring-2 focus:ring-[#DC3545] focus:border-transparent max-md:bg-white max-md:shadow-md max-md:transition-colors max-md:hover:border-[#DC3545]/40 max-md:hover:bg-gray-50"
//                     />
//                     {filterState.searchTerm && (
//                       <button
//                         onClick={() => {
//                           setFilterState((prev) => ({
//                             ...prev,
//                             searchTerm: "",
//                           }));
//                           clearFilterState();
//                         }}
//                         className="absolute right-4 top-1/2 transform -translate-y-1/2 text-gray-400 hover:text-gray-600 transition-colors"
//                         aria-label="Clear search"
//                       >
//                         <X className="h-4 w-4" />
//                       </button>
//                     )}
//                   </div>

//                   <div className="flex w-full min-w-0 flex-wrap items-center gap-3 md:contents max-md:flex-nowrap max-md:gap-2">
//                     <Select
//                       value={filterState.listSort}
//                       onValueChange={(v) =>
//                         setFilterState((prev) => ({
//                           ...prev,
//                           listSort: v as RestaurantListSort,
//                         }))
//                       }
//                     >
//                       <SelectTrigger
//                         aria-label="Sort restaurants"
//                         className="h-auto w-[152px] shrink-0 gap-2 rounded-xl border border-gray-200 px-3 py-3 text-[#DC3545] hover:border-[#DC3545] focus:ring-[#DC3545] max-md:min-w-0 max-md:flex-1 max-md:bg-white max-md:shadow-md max-md:transition-colors max-md:hover:border-[#DC3545]/40 max-md:hover:bg-gray-50"
//                       >
//                         <ArrowDownWideNarrow className="h-5 w-5 shrink-0" />
//                         <SelectValue />
//                       </SelectTrigger>
//                       <SelectContent className="z-[80]">
//                         <SelectItem value="closest">Closest</SelectItem>
//                       </SelectContent>
//                     </Select>

//                     <div className="contents md:contents">
//                       <div className="contents md:hidden">
//                         <Popover
//                           open={uiState.showFilters && isNarrowViewport}
//                           onOpenChange={(open) =>
//                             setUIState((prev) => ({
//                               ...prev,
//                               showFilters: open,
//                             }))
//                           }
//                         >
//                           <PopoverTrigger asChild>
//                             <Button
//                               type="button"
//                               variant="outline"
//                               aria-label={
//                                 hasFilters
//                                   ? "Filters (filters applied)"
//                                   : "Filters"
//                               }
//                               aria-expanded={uiState.showFilters}
//                               className="relative flex h-full min-w-0 flex-1 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-gray-200 bg-white px-4 py-3 shadow-md transition-colors hover:border-[#DC3545]/40 hover:bg-gray-50 max-md:flex-1 md:hidden"
//                             >
//                               {hasFilters && (
//                                 <span
//                                   className="pointer-events-none absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-[#DC3545] ring-2 ring-white"
//                                   aria-hidden
//                                 />
//                               )}
//                               <SlidersHorizontal className="h-5 w-5 text-[#DC3545]" />
//                               <span className="font-medium text-[#DC3545]">
//                                 Filters
//                               </span>
//                             </Button>
//                           </PopoverTrigger>
//                           <PopoverContent
//                             align="end"
//                             side="bottom"
//                             sideOffset={10}
//                             className="z-[85] w-[min(calc(100vw-1rem),18.5rem)] max-h-[min(74dvh,26rem)] overflow-y-auto border border-gray-200 bg-[#FFFBF7] p-3 shadow-lg md:hidden"
//                             onOpenAutoFocus={(e) => e.preventDefault()}
//                           >
//                             {buildFiltersPanel(true)}
//                           </PopoverContent>
//                         </Popover>
//                       </div>
//                       <Button
//                         type="button"
//                         variant="outline"
//                         onClick={() =>
//                           setUIState((prev) => ({
//                             ...prev,
//                             showFilters: !prev.showFilters,
//                           }))
//                         }
//                         aria-label={
//                           hasFilters ? "Filters (filters applied)" : "Filters"
//                         }
//                         aria-expanded={uiState.showFilters}
//                         className="relative hidden h-auto shrink-0 items-center justify-center gap-1.5 rounded-xl border border-gray-200 px-4 py-3 transition-colors hover:border-[#DC3545] md:inline-flex md:w-[152px]"
//                       >
//                         {hasFilters && (
//                           <span
//                             className="pointer-events-none absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-[#DC3545] ring-2 ring-white"
//                             aria-hidden
//                           />
//                         )}
//                         <SlidersHorizontal className="h-5 w-5 text-[#DC3545]" />
//                         <span className="font-medium text-[#DC3545]">
//                           Filters
//                         </span>
//                       </Button>
//                     </div>
//                   </div>
//                 </div>
//               </div>
//             </div>
//           </div>
//         </section>

//         {uiState.showFilters && (
//           <div className="hidden border-b border-gray-100 bg-white px-4 pb-6 md:block">
//             {buildFiltersPanel(false)}
//           </div>
//         )}

//         <section
//           className="w-full border-b border-gray-100 bg-[#FFFBF7] py-4 sm:py-5 md:py-6 max-md:fixed max-md:inset-0 max-md:z-0 max-md:border-0 max-md:bg-transparent max-md:p-0 max-md:py-0"
//           aria-label="Map near you"
//         >
//           <div className="mx-auto flex h-full w-full max-w-6xl flex-col px-4 max-md:h-full max-md:max-w-none max-md:px-0">
//             <div className="mb-2 flex items-center justify-between gap-2 sm:mb-3 max-md:hidden">
//               <h2 className="text-sm font-semibold text-gray-900 sm:text-base">
//                 Explore nearby
//               </h2>
//               <span className="hidden text-xs text-gray-500 sm:inline">
//                 Pan, zoom, or click to search from a point
//               </span>
//             </div>
//             <div className="relative z-0 isolate h-[min(38vh,240px)] min-h-[200px] overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm ring-1 ring-black/[0.04] sm:h-64 sm:min-h-[240px] md:h-72 lg:h-80 max-md:h-full max-md:min-h-0 max-md:flex-1 max-md:rounded-none max-md:border-0 max-md:ring-0 max-md:shadow-none">
//               <UserLocationMap
//                 className="min-h-0 max-md:h-full"
//                 isInteractionLocked={filtersHydrated && isRestaurantsFetching}
//                 onViewDeal={handleRestaurantNavigate}
//                 restaurants={mapRestaurantMarkers}
//               />
//             </div>
//             <p className="mt-2 text-center text-[11px] leading-snug text-gray-500 sm:text-left sm:text-xs max-md:hidden">
//               {isUserLocationShared
//                 ? "Showing restaurants near the pin. Tap the map to move it."
//                 : `Showing restaurants around ${DEFAULT_MAP_LOCATION_LABEL}. Tap the map to pick a spot.`}
//             </p>
//           </div>
//         </section>

//         {!isMobile && renderPostMapContent()}

//         {isMobile && (
//           <Drawer
//             open
//             onOpenChange={() => undefined}
//             dismissible={false}
//             modal={false}
//             shouldScaleBackground={false}
//             noBodyStyles
//             snapPoints={[
//               MOBILE_RESTAURANTS_DRAWER_PEEK,
//               MOBILE_RESTAURANTS_DRAWER_EXPANDED,
//             ]}
//             activeSnapPoint={mobileDrawerSnap}
//             setActiveSnapPoint={setMobileDrawerSnap}
//           >
//             <DrawerContent className="border-[#FFFBF7] bg-[#FFFBF7] p-0 [&>div:first-child]:bg-gray-400/80">
//               <div className="flex max-h-[calc(90dvh-1.5rem)] flex-col overflow-hidden">
//                 <p className="sr-only">
//                   Restaurant list, cuisines and carousels. Drag the handle up
//                   for more.
//                 </p>
//                 <div
//                   ref={mobileDrawerScrollRef}
//                   className={
//                     isMobileDrawerExpandedForInnerScroll
//                       ? "min-h-0 flex-1 overflow-y-auto overscroll-contain pb-[calc(1rem+env(safe-area-inset-bottom))]"
//                       : "min-h-0 flex-1 overflow-y-hidden overscroll-none pb-[calc(1rem+env(safe-area-inset-bottom))]"
//                   }
//                   {...(isMobileDrawerExpandedForInnerScroll
//                     ? { "data-vaul-no-drag": true }
//                     : {})}
//                 >
//                   {renderPostMapContent()}
//                 </div>
//               </div>
//             </DrawerContent>
//           </Drawer>
//         )}
//       </main>
//     </>
//   );
// }

// update
"use client";
import {
  Search,
  SlidersHorizontal,
  X,
  Tag,
  Heart,
  ArrowDownWideNarrow,
  MapPin,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
  useLayoutEffect,
} from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useScrollPreservation } from "@/hooks/use-scroll-preservation";
import { FlavourSection } from "@/components/FlavourSection";
import { AuthCarouselList } from "@/components/AuthCarouselList";
import { RestaurantCardSkeleton } from "@/components/restaurant-card-skeleton";
import Image from "next/image";
import { toast } from "react-toastify";
import { useAuth } from "@/context/auth-context";
import { redirectSignedOutToJoin } from "@/lib/join-href";
import {
  DEFAULT_MAP_CENTER_LAT_LNG,
  DEFAULT_MAP_LOCATION_LABEL,
  DEFAULT_MAP_DISTANCE_FILTER_SELECTION,
  DEFAULT_RESTAURANT_DISTANCE_FILTER_MILES,
  RESTAURANT_DISTANCE_FILTER_ALL,
  RESTAURANT_DISTANCE_OPTIONS_MILES,
  isRestaurantDistanceFilterSelection,
  type RestaurantDistanceFilterSelection,
} from "@/lib/constants";
import {
  USER_LAT_LNG_SESSION_KEY,
  USER_LOCATION_STORAGE_EVENT,
} from "@/lib/user-location-session";
import dynamic from "next/dynamic";
import { Drawer, DrawerContent } from "@/components/ui/drawer";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { RestaurantPageClient } from "@/app/(app)/restaurant/[id]/restaurant-page-client";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useIsMobile } from "@/components/ui/use-mobile";
import { cn } from "@/lib/utils";
import { applyMapClientRestaurantFilters } from "@/lib/map-client-restaurant-filter";
import {
  MAP_LIST_VIRTUAL_THRESHOLD,
  MapRestaurantsVirtualList,
} from "@/components/map-restaurants-virtual-list";
import {
  WeeklyAvailabilityBadge,
  getOfferWeeklyAvailability,
} from "@/components/weekly-claim/weekly-availability-badge";

const UserLocationMap = dynamic(
  () => import("@/components/user-location-map"),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full w-full flex-col items-center justify-center bg-[#E5E3DF]">
        <div className="h-10 w-10 animate-spin rounded-full border-4 border-gray-300 border-t-[#eb221c]" />
        <p className="mt-4 text-sm font-medium text-gray-500">Loading map...</p>
      </div>
    ),
  },
);

type Category = {
  id: string;
  name: string;
};

type OfferData = {
  id: string;
  title: string;
  tags?: string[];
  startDate?: string;
  expiryDate?: string;
  status?: string;
  totalCodes: number | null;
  codesRedeemed: number;
  expiresAt?: string;
  isUnlimited?: boolean;
  validHours?: string;
};

type Restaurant = {
  id: string;
  slug: string;
  name: string;
  /** Miles from search origin (user or default); computed on API only. */
  distanceMiles?: number;
  lat?: number | null;
  lng?: number | null;
  cuisine?: string;
  location?: string;
  address?: string;
  city?: string;
  state?: string;
  zipCode?: string;
  addressLink?: string;
  area?: string | string[];
  /** Map API (`mapList`): category ObjectIds for client-side filtering. */
  categoryIds?: string[];
  /** Map API: raw offer valid-days blobs for client-side day filters. */
  validDays?: unknown;
  rating?: number;
  dealsCount: number;
  offers: OfferData[];
  imageUrl: string;
  dineIn?: boolean;
  dineOut?: boolean;
  priceRange?: string;
  openingHours?: string;
  category?: Category[];
  deliveryAvailable?: boolean;
};

type RestaurantsListPageResponse = {
  success: boolean;
  message?: string;
  restaurants: Restaurant[];
  pagination: {
    currentPage: number;
    totalPages: number;
    hasNextPage: boolean;
    hasPrevPage?: boolean;
    limit?: number;
    totalRestaurants?: number;
  };
};

const DEFAULT_RESTAURANT_LIST_SORT = "closest" as const;
type RestaurantListSort = typeof DEFAULT_RESTAURANT_LIST_SORT;

function isRestaurantListSort(v: unknown): v is RestaurantListSort {
  return v === DEFAULT_RESTAURANT_LIST_SORT;
}

/** Session restore: map default is All; legacy saves used 25 mi as the old default. */
function restoredMapMaxDistanceMiles(
  raw: unknown,
): RestaurantDistanceFilterSelection {
  if (raw === DEFAULT_RESTAURANT_DISTANCE_FILTER_MILES) {
    return DEFAULT_MAP_DISTANCE_FILTER_SELECTION;
  }
  if (isRestaurantDistanceFilterSelection(raw)) {
    return raw;
  }
  return DEFAULT_MAP_DISTANCE_FILTER_SELECTION;
}

type RestaurantsListFilters = {
  search: string;
  categoryId: string;
  dineIn: boolean;
  dineOut: boolean;
  days: string;
  mealTimes: string;
  maxDistanceMiles: RestaurantDistanceFilterSelection;
  userLat: number;
  userLng: number;
  sortBy: RestaurantListSort;
};

const RESTAURANTS_LIST_QUERY_KEY_ROOT = ["restaurants", "all"] as const;

/** Mobile map drawer snap fractions (vaul: fraction of viewport height). */
const MOBILE_RESTAURANTS_DRAWER_PEEK = 0.12;
const MOBILE_RESTAURANTS_DRAWER_EXPANDED = 0.9;

function buildRestaurantsListParams(
  f: RestaurantsListFilters,
): URLSearchParams {
  const params = new URLSearchParams();
  if (f.search) params.append("search", f.search);
  if (f.categoryId) params.append("categoryId", f.categoryId);
  if (f.dineIn) params.append("dineIn", "true");
  if (f.dineOut) params.append("dineOut", "true");
  if (f.days) params.append("days", f.days);
  if (f.mealTimes) params.append("mealTimes", f.mealTimes);
  params.append("maxDistanceMiles", String(f.maxDistanceMiles));
  params.append("userLat", String(f.userLat));
  params.append("userLng", String(f.userLng));
  params.append("sortBy", f.sortBy);
  /** Slim DB projection + payload for /map list only (see `/api/restaurants/all`). */
  params.append("mapList", "1");
  return params;
}

async function fetchRestaurantsList(
  f: RestaurantsListFilters,
  signal?: AbortSignal,
): Promise<RestaurantsListPageResponse> {
  const params = buildRestaurantsListParams(f);
  const response = await fetch(`/api/restaurants/all?${params.toString()}`, {
    method: "GET",
    headers: { "Content-Type": "application/json" },
    signal,
  });
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(
      (errorData as { message?: string }).message ||
      `Server error: ${response.status}`,
    );
  }
  const data = (await response.json()) as RestaurantsListPageResponse;

  if (!data.success || !Array.isArray(data.restaurants)) {
    throw new Error(data.message || "Invalid response format");
  }
  return data;
}

type AreaOption = {
  value: string;
  label: string;
};

type CuisineOption = {
  value: string;
  label: string;
};

function useDebounce<T>(value: T, delay: number): T {
  const [debouncedValue, setDebouncedValue] = useState<T>(value);

  useEffect(() => {
    const handler = setTimeout(() => {
      setDebouncedValue(value);
    }, delay);

    return () => {
      clearTimeout(handler);
    };
  }, [value, delay]);

  return debouncedValue;
}

interface FilterState {
  searchTerm: string;
  selectedCuisines: string[];
  selectedCuisineIds: string[];
  selectedDays: string[];
  selectedDayValues: string[];
  selectedDining: string[];
  selectedMealTimes: string[];
  maxDistanceMiles: RestaurantDistanceFilterSelection;
  listSort: RestaurantListSort;
}

interface MetaState {
  areas: AreaOption[];
  areasLoading: boolean;
  areasError: string | null;
  cuisineTypes: CuisineOption[];
  cuisineTypesLoading: boolean;
  cuisineTypesError: string | null;
  // categories: Array<{
  //   _id: string
  //   id: string
  //   name: string
  //   restaurantCount: number
  //   offersCount: number
  //   isGlobal: boolean
  //   priority?: number
  // }>
  // categoriesLoading: boolean
  // categoriesError: string | null
}

interface UIState {
  showFilters: boolean;
  showMobileMenu: boolean;
  showAllCuisines: boolean;
  unlockModalRestaurant: Restaurant | null;
  selectedRestaurantIdForDeal: string | null;
}

const DAYS_AVAILABLE = [
  { value: "monday", label: "Mon" },
  { value: "tuesday", label: "Tue" },
  { value: "wednesday", label: "Wed" },
  { value: "thursday", label: "Thu" },
  { value: "friday", label: "Fri" },
  { value: "saturday", label: "Sat" },
  { value: "sunday", label: "Sun" },
] as const;

const MEAL_TIMES = [
  "Morning 7am-12pm",
  "Afternoon 12pm-5pm",
  "Evening 5pm-late!",
] as const;

export default function MapPage() {
  const { saveScrollPosition, clearScrollPosition } = useScrollPreservation();
  const router = useRouter();
  const { user, isAuthenticated, authLoading } = useAuth();
  const isMobile = useIsMobile();
  const [isNarrowViewport, setIsNarrowViewport] = useState(false);
  useLayoutEffect(() => {
    const mq = window.matchMedia("(max-width: 767px)");
    const apply = () => setIsNarrowViewport(mq.matches);
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, []);
  const mobileDrawerScrollRef = useRef<HTMLDivElement>(null);
  const [mobileDrawerSnap, setMobileDrawerSnap] = useState<
    number | string | null
  >(MOBILE_RESTAURANTS_DRAWER_PEEK);

  const [mapFilteredRestaurantIds, setMapFilteredRestaurantIds] = useState<string[] | null>(null);

  const isMobileDrawerExpandedForInnerScroll = useMemo(() => {
    if (typeof mobileDrawerSnap !== "number") return false;
    return mobileDrawerSnap >= MOBILE_RESTAURANTS_DRAWER_EXPANDED - 0.02;
  }, [mobileDrawerSnap]);

  useEffect(() => {
    if (!isMobile) return;
    const el = mobileDrawerScrollRef.current;
    if (!el) return;

    const onWheel = (e: WheelEvent) => {
      if (isMobileDrawerExpandedForInnerScroll) return;
      if (e.deltaY < 0) {
        e.preventDefault();
        setMobileDrawerSnap(MOBILE_RESTAURANTS_DRAWER_EXPANDED);
      }
    };

    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [isMobile, isMobileDrawerExpandedForInnerScroll]);
  // UIState ke saath yeh state add karein
  const [favorites, setFavorites] = useState<Set<string>>(new Set());
  const [favoritesLoading, setFavoritesLoading] = useState<Set<string>>(
    new Set(),
  );

  // User ke favorites fetch karein
  useEffect(() => {
    const fetchFavorites = async () => {
      if (!user) return;

      try {
        const res = await fetch("/api/favorites", {
          headers: { "Content-Type": "application/json" },
        });
        const data = await res.json();

        if (data.success && data.restaurants) {
          const favIds: any = new Set(
            data.restaurants.map((r: any) => r._id || r.id),
          );
          setFavorites(favIds);
        }
      } catch (err) {
        console.error("Failed to fetch favorites:", err);
      }
    };

    fetchFavorites();
  }, [user]);

  const handleHeartClick = useCallback(
    async (
      e: React.MouseEvent,
      restaurantId: string,
      restaurantName: string,
    ) => {
      e.preventDefault();
      e.stopPropagation();

      if (!user) {
        if (!authLoading) redirectSignedOutToJoin("premium");
        return;
      }

      setFavorites((prev) => {
        const isLiked = prev.has(restaurantId);
        const newSet = new Set(prev);

        if (isLiked) {
          newSet.delete(restaurantId);
        } else {
          newSet.add(restaurantId);
        }

        return newSet;
      });

      try {
        await fetch("/api/favorites/toggle", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            restaurantId,
            userId:
              (user as any).id || (user as any)._id || (user as any).userId,
          }),
        });
      } catch (err) {
        console.error("Favorite toggle error:", err);
      }
    },
    [user, authLoading],
  );

  const [filterState, setFilterState] = useState<FilterState>({
    searchTerm: "",
    selectedCuisines: [],
    selectedCuisineIds: [],
    selectedDays: [],
    selectedDayValues: [],
    selectedDining: [],
    selectedMealTimes: [],
    maxDistanceMiles: DEFAULT_MAP_DISTANCE_FILTER_SELECTION,
    listSort: DEFAULT_RESTAURANT_LIST_SORT,
  });

  const [userOrigin, setUserOrigin] = useState<{ lat: number; lng: number }>(
    () => ({
      lat: DEFAULT_MAP_CENTER_LAT_LNG.lat,
      lng: DEFAULT_MAP_CENTER_LAT_LNG.lng,
    }),
  );

  /** True when `userLatLng` in sessionStorage is a saved device location (not default center). */
  const [isUserLocationShared, setIsUserLocationShared] = useState(false);

  const [uiState, setUIState] = useState<UIState>({
    showFilters: false,
    showMobileMenu: false,
    showAllCuisines: false,
    unlockModalRestaurant: null,
    selectedRestaurantIdForDeal: null,
  });

  const [metaState, setMetaState] = useState<MetaState>({
    areas: [],
    areasLoading: true,
    areasError: null,
    cuisineTypes: [],
    cuisineTypesLoading: true,
    cuisineTypesError: null,
    // categories: [],
    // categoriesLoading: true,
    // categoriesError: null
  });

  const [carouselVisibility, setCarouselVisibility] = useState<
    Record<string, boolean>
  >({
    "available-everywhere": true,
  });

  // const [loadedCategories, setLoadedCategories] = useState<Set<string>>(new Set())
  // const [clickedCategoryId, setClickedCategoryId] = useState<string | null>(null)

  const debouncedSearchTerm = useDebounce(filterState.searchTerm, 500);
  const [filtersHydrated, setFiltersHydrated] = useState(false);
  const saveFilterState = useCallback(() => {
    const filterData = {
      searchTerm: filterState.searchTerm,
      selectedCuisines: filterState.selectedCuisines,
      selectedCuisineIds: filterState.selectedCuisineIds,
      selectedDays: filterState.selectedDays,
      selectedDayValues: filterState.selectedDayValues,
      selectedDining: filterState.selectedDining,
      selectedMealTimes: filterState.selectedMealTimes,
      maxDistanceMiles: filterState.maxDistanceMiles,
      listSort: filterState.listSort,
    };
    const existing = sessionStorage.getItem("restaurantFilters");
    let merged: Record<string, unknown> = { ...filterData };
    if (existing) {
      try {
        const prev = JSON.parse(existing) as Record<string, unknown>;
        merged = {
          ...prev,
          ...filterData,
        };
      } catch {
        /* keep filterData only */
      }
    }
    sessionStorage.setItem("restaurantFilters", JSON.stringify(merged));
  }, [filterState]);

  const restoreFilterState = useCallback(() => {
    try {
      const savedFilters = sessionStorage.getItem("restaurantFilters");
      if (savedFilters) {
        const savedState = JSON.parse(savedFilters);
        setFilterState({
          searchTerm: savedState.searchTerm || "",
          selectedCuisines: savedState.selectedCuisines || [],
          selectedCuisineIds: savedState.selectedCuisineIds || [],
          selectedDays: savedState.selectedDays || [],
          selectedDayValues: savedState.selectedDayValues || [],
          selectedDining: savedState.selectedDining || [],
          selectedMealTimes: savedState.selectedMealTimes || [],
          maxDistanceMiles: restoredMapMaxDistanceMiles(
            savedState.maxDistanceMiles,
          ),
          listSort: isRestaurantListSort(savedState.listSort)
            ? savedState.listSort
            : DEFAULT_RESTAURANT_LIST_SORT,
        });
        setUIState((prev) => ({
          ...prev,
          showFilters: false,
        }));
      }
    } catch (error) {
      console.error("Failed to restore filter state:", error);
    }
  }, []);

  const clearFilterState = useCallback(() => {
    sessionStorage.removeItem("restaurantFilters");
  }, []);

  const restaurantsListFilters = useMemo<RestaurantsListFilters>(
    () => ({
      search: debouncedSearchTerm.trim(),
      categoryId: filterState.selectedCuisineIds.join(","),
      dineIn: filterState.selectedDining.includes("dine-in"),
      dineOut: filterState.selectedDining.includes("takeaway"),
      days: filterState.selectedDayValues.join(","),
      mealTimes: filterState.selectedMealTimes.join(","),
      maxDistanceMiles: filterState.maxDistanceMiles,
      userLat: userOrigin.lat,
      userLng: userOrigin.lng,
      sortBy: filterState.listSort,
    }),
    [
      debouncedSearchTerm,
      filterState.selectedCuisineIds,
      filterState.selectedDining,
      filterState.selectedDayValues,
      filterState.selectedMealTimes,
      filterState.maxDistanceMiles,
      filterState.listSort,
      userOrigin.lat,
      userOrigin.lng,
    ],
  );

  const {
    data: restaurantsListResponse,
    error: restaurantsQueryError,
    isFetching: isRestaurantsFetching,
    isPending,
  } = useQuery({
    queryKey: [
      ...RESTAURANTS_LIST_QUERY_KEY_ROOT,
      restaurantsListFilters,
    ] as const,
    queryFn: ({ signal }) =>
      fetchRestaurantsList(restaurantsListFilters, signal),
    enabled: filtersHydrated,
    placeholderData: keepPreviousData,
  });

  const apiRestaurants = restaurantsListResponse?.restaurants ?? [];

  /** While a filtered request is in flight, narrow previous (`keepPreviousData`) rows on the client first. */
  const restaurants = useMemo(() => {
    if (isRestaurantsFetching && apiRestaurants.length > 0) {
      return applyMapClientRestaurantFilters(
        apiRestaurants,
        restaurantsListFilters,
      ) as Restaurant[];
    }
    return apiRestaurants;
  }, [apiRestaurants, isRestaurantsFetching, restaurantsListFilters]);

  const listErrorMessage =
    restaurantsQueryError instanceof Error
      ? restaurantsQueryError.message
      : restaurantsQueryError
        ? String(restaurantsQueryError)
        : null;

  const listLoadingInitial =
    isPending || (isRestaurantsFetching && restaurants.length === 0);

  useEffect(() => {
    const readOrigin = () => {
      try {
        const raw = sessionStorage.getItem(USER_LAT_LNG_SESSION_KEY);
        if (!raw) {
          setIsUserLocationShared(false);
          setUserOrigin({
            lat: DEFAULT_MAP_CENTER_LAT_LNG.lat,
            lng: DEFAULT_MAP_CENTER_LAT_LNG.lng,
          });
          return;
        }
        const parsed = JSON.parse(raw) as { lat?: unknown; lng?: unknown };
        if (
          typeof parsed.lat === "number" &&
          typeof parsed.lng === "number" &&
          Number.isFinite(parsed.lat) &&
          Number.isFinite(parsed.lng)
        ) {
          setIsUserLocationShared(true);
          setUserOrigin({ lat: parsed.lat, lng: parsed.lng });
        } else {
          setIsUserLocationShared(false);
          setUserOrigin({
            lat: DEFAULT_MAP_CENTER_LAT_LNG.lat,
            lng: DEFAULT_MAP_CENTER_LAT_LNG.lng,
          });
        }
      } catch {
        setIsUserLocationShared(false);
        setUserOrigin({
          lat: DEFAULT_MAP_CENTER_LAT_LNG.lat,
          lng: DEFAULT_MAP_CENTER_LAT_LNG.lng,
        });
      }
    };

    readOrigin();
    window.addEventListener(USER_LOCATION_STORAGE_EVENT, readOrigin);
    return () =>
      window.removeEventListener(USER_LOCATION_STORAGE_EVENT, readOrigin);
  }, []);

  useEffect(() => {
    restoreFilterState();
    setFiltersHydrated(true);
  }, [restoreFilterState]);

  const handleSearchChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      setFilterState((prev) => ({ ...prev, searchTerm: e.target.value }));
      clearScrollPosition();
      clearFilterState();
    },
    [clearScrollPosition, clearFilterState],
  );

  useEffect(() => {
    const fetchMetadata = async () => {
      try {
        const [areasResponse, cuisinesResponse] = await Promise.all([
          fetch("/api/areas", { next: { revalidate: 300 } }),
          fetch("/api/admin/categories?dropdown=true", {
            next: { revalidate: 300 },
          }),
          // fetch("/api/categories", { next: { revalidate: 60 } })
        ]);

        if (areasResponse.ok) {
          const areasData = await areasResponse.json();
          if (areasData.success && areasData.areas) {
            const transformedAreas = areasData.areas
              .filter((area: any) => !area.hideRestaurant)
              .map((area: any) => ({
                value: area._id,
                label: area.name,
              }));

            setMetaState((prev) => ({
              ...prev,
              areas: transformedAreas,
              areasLoading: false,
            }));
          } else {
            throw new Error(areasData.message || "Failed to fetch areas");
          }
        } else {
          setMetaState((prev) => ({
            ...prev,
            areasError: "Failed to fetch areas",
            areasLoading: false,
          }));
        }

        if (cuisinesResponse.ok) {
          const cuisinesData = await cuisinesResponse.json();
          if (cuisinesData.success && Array.isArray(cuisinesData.categories)) {
            const transformedCategories = cuisinesData.categories
              .filter((cat: { isActive: boolean }) => cat.isActive)
              .map(
                (category: { _id: string; name: string; image?: string }) => ({
                  value: category._id,
                  label: category.name,
                  image: category.image || undefined,
                }),
              );
            // .sort((a: { label: string }, b: { label: string }) =>
            //   a.label.localeCompare(b.label)
            // )

            setMetaState((prev) => ({
              ...prev,
              cuisineTypes: transformedCategories,
              cuisineTypesLoading: false,
            }));
          } else {
            throw new Error(cuisinesData.message || "Failed to fetch cuisines");
          }
        } else {
          setMetaState((prev) => ({
            ...prev,
            cuisineTypesError: "Failed to fetch cuisines",
            cuisineTypesLoading: false,
          }));
        }

        // if (categoriesResponse.ok) {
        //   const categoriesData = await categoriesResponse.json()
        //   if (categoriesData.success && Array.isArray(categoriesData.categories)) {
        //     const transformedCategories = categoriesData.categories
        //       .map((category: any) => {
        //         const restaurantAreas = new Set<string>()
        //         if (category.restaurants && Array.isArray(category.restaurants)) {
        //           category.restaurants.forEach((restaurant: any) => {
        //             const areas = Array.isArray(restaurant.area) ? restaurant.area : [restaurant.area]
        //             areas.forEach((areaId: any) => {
        //               if (areaId) restaurantAreas.add(areaId.toString())
        //             })
        //           })
        //         }
        //         const isGlobal = restaurantAreas.size >= 3 || category.restaurantCount >= 10

        //         return {
        //           _id: category._id,
        //           id: category._id.toString(),
        //           name: category.name,
        //           priority: category.priority ?? 999,
        //           restaurantCount: category.restaurantCount || 0,
        //           offersCount: category.offersCount || 0,
        //           isGlobal
        //         }
        //       })
        //       .filter((cat: any) => cat.offersCount > 0)
        //       .sort((a: any, b: any) => {
        //         const priorityA = a.priority ?? 999
        //         const priorityB = b.priority ?? 999
        //         if (priorityA !== priorityB) {
        //           return priorityA - priorityB
        //         }
        //         if (b.offersCount !== a.offersCount) {
        //           return b.offersCount - a.offersCount
        //         }
        //         return a.name.localeCompare(b.name)
        //       })

        //     setMetaState(prev => ({
        //       ...prev,
        //       categories: transformedCategories,
        //       categoriesLoading: false
        //     }))

        //     const initialCategories = transformedCategories.slice(0, 5).map((cat: any) => cat.id)
        //     setLoadedCategories(new Set(initialCategories))
        //   } else {
        //     throw new Error(categoriesData.message || "Failed to fetch categories")
        //   }
        // } else {
        //   setMetaState(prev => ({
        //     ...prev,
        //     categoriesError: "Failed to fetch categories",
        //     categoriesLoading: false
        //   }))
        // }
      } catch (error) {
        const errorMessage =
          error instanceof Error ? error.message : String(error);
        setMetaState((prev) => ({
          ...prev,
          areasError: errorMessage,
          cuisineTypesError: errorMessage,
          categoriesError: errorMessage,
          areasLoading: false,
          cuisineTypesLoading: false,
          // categoriesLoading: false
        }));
      }
    };

    fetchMetadata();
  }, []);

  const toggleCuisine = useCallback(
    (cuisineId: string, cuisineLabel: string) => {
      const isAdding = !filterState.selectedCuisineIds.includes(cuisineId);

      const newSelectedCuisineIds = isAdding
        ? [...filterState.selectedCuisineIds, cuisineId]
        : filterState.selectedCuisineIds.filter((id) => id !== cuisineId);
      const newSelectedCuisines = isAdding
        ? [...filterState.selectedCuisines, cuisineLabel]
        : filterState.selectedCuisines.filter(
          (label) => label !== cuisineLabel,
        );

      setFilterState((prev) => ({
        ...prev,
        selectedCuisineIds: newSelectedCuisineIds,
        selectedCuisines: newSelectedCuisines,
      }));
    },
    [filterState.selectedCuisineIds, filterState.selectedCuisines],
  );

  const toggleDay = useCallback((dayValue: string, dayLabel: string) => {
    setFilterState((prev) => ({
      ...prev,
      selectedDayValues: prev.selectedDayValues.includes(dayValue)
        ? prev.selectedDayValues.filter((v) => v !== dayValue)
        : [...prev.selectedDayValues, dayValue],
      selectedDays: prev.selectedDays.includes(dayLabel)
        ? prev.selectedDays.filter((l) => l !== dayLabel)
        : [...prev.selectedDays, dayLabel],
    }));
  }, []);

  const toggleDining = useCallback((option: string) => {
    setFilterState((prev) => ({
      ...prev,
      selectedDining: prev.selectedDining.includes(option)
        ? prev.selectedDining.filter((o) => o !== option)
        : [...prev.selectedDining, option],
    }));
  }, []);

  const toggleMealTime = useCallback((mealTime: string) => {
    setFilterState((prev) => ({
      ...prev,
      selectedMealTimes: prev.selectedMealTimes.includes(mealTime)
        ? prev.selectedMealTimes.filter((m) => m !== mealTime)
        : [...prev.selectedMealTimes, mealTime],
    }));
  }, []);

  const setMaxDistanceMiles = useCallback(
    (value: RestaurantDistanceFilterSelection) => {
      setFilterState((prev) => ({ ...prev, maxDistanceMiles: value }));
    },
    [],
  );

  const getAreaNames = useCallback(
    (areaData: string | string[], areasList: AreaOption[]) => {
      const areaIds = Array.isArray(areaData) ? areaData : [areaData];
      const names = areaIds
        .map((areaId) => {
          const area = areasList.find((a) => a.value === areaId);
          return area ? area.label : null;
        })
        .filter(Boolean);
      return names.length > 0 ? names.join(", ") : "Location not available";
    },
    [],
  );

  const handleRestaurantNavigate = useCallback(
    async (restaurantPathSegment: string, offerId?: string) => {
      setUIState((prev) => ({ ...prev, selectedRestaurantIdForDeal: restaurantPathSegment }));
    },
    [],
  );

  const baseVisibleRestaurants = useMemo(() => {
    return restaurants.filter(
      (restaurant) => (restaurant.offers?.length ?? 0) > 0,
    );
  }, [restaurants]);

  const visibleRestaurants = useMemo(() => {
    if (mapFilteredRestaurantIds !== null) {
      const idSet = new Set(mapFilteredRestaurantIds);
      return baseVisibleRestaurants.filter(r => idSet.has(r.id));
    }
    return baseVisibleRestaurants;
  }, [baseVisibleRestaurants, mapFilteredRestaurantIds]);

  const mapRestaurantMarkers = useMemo(
    () =>
      baseVisibleRestaurants
        .filter(
          (restaurant) =>
            typeof restaurant.lat === "number" &&
            Number.isFinite(restaurant.lat) &&
            typeof restaurant.lng === "number" &&
            Number.isFinite(restaurant.lng),
        )
        .map((restaurant) => ({
          id: restaurant.id,
          slug: restaurant.slug?.trim() ? restaurant.slug : restaurant.id,
          name: restaurant.name,
          lat: restaurant.lat as number,
          lng: restaurant.lng as number,
          distanceMiles: restaurant.distanceMiles,
          imageUrl: restaurant.imageUrl || "/placeholder.svg",
          offerSummary:
            restaurant.offers?.[0]?.title?.trim() ||
            (restaurant.dealsCount > 0
              ? `${restaurant.dealsCount} active deals`
              : "Special offers"),
          firstOfferId: restaurant.offers?.[0]?.id,
        })),
    [baseVisibleRestaurants],
  );

  const hasFilters = useMemo(() => {
    return !!(
      filterState.selectedCuisineIds.length > 0 ||
      filterState.selectedDining.length > 0 ||
      filterState.selectedDayValues.length > 0 ||
      filterState.selectedMealTimes.length > 0 ||
      filterState.maxDistanceMiles !==
      DEFAULT_MAP_DISTANCE_FILTER_SELECTION ||
      debouncedSearchTerm
    );
  }, [
    filterState.selectedCuisineIds.length,
    filterState.selectedDining.length,
    filterState.selectedDayValues.length,
    filterState.selectedMealTimes.length,
    filterState.maxDistanceMiles,
    debouncedSearchTerm,
  ]);

  const sectionTitle = useMemo(() => {
    if (filterState.selectedCuisines.length > 0) {
      return filterState.selectedCuisines.join(", ");
    }
    return "All Restaurants";
  }, [filterState.selectedCuisines]);

  // Determine if carousels should be shown
  const shouldShowCarousels = useMemo(() => {
    // Hide carousels if there's an active search
    if (debouncedSearchTerm.trim()) {
      return false;
    }

    // Hide carousels if any categories are selected
    if (filterState.selectedCuisineIds.length > 0) {
      return false;
    }

    return true;
  }, [debouncedSearchTerm, filterState.selectedCuisineIds]);

  // const handleUnlockClick = useCallback((restaurant: Restaurant) => {
  //   setUIState(prev => ({ ...prev, unlockModalRestaurant: restaurant }))
  // }, [])

  // const sortedCategories = useMemo(() => {
  //   if (metaState.categoriesLoading) return []

  //   // Get all categories from metaState.categories
  //   const categoriesFromMeta = [...metaState.categories]

  //   // Get clicked categories that might not be in metaState.categories
  //   const clickedCategoriesNotInMeta = filterState.selectedCuisineIds
  //     .filter(cuisineId => {
  //       // Check if this cuisine is already in metaState.categories
  //       const existsInMeta = categoriesFromMeta.some(cat => cat.id === cuisineId)
  //       if (existsInMeta) return false

  //       // Check if it's in loadedCategories (user clicked it)
  //       if (!loadedCategories.has(cuisineId)) return false

  //       // Find the cuisine name from cuisineTypes
  //       const cuisine = metaState.cuisineTypes.find(c => c.value === cuisineId)
  //       return !!cuisine
  //     })
  //     .map(cuisineId => {
  //       const cuisine = metaState.cuisineTypes.find(c => c.value === cuisineId)
  //       if (!cuisine) return null
  //       return {
  //         _id: cuisineId,
  //         id: cuisineId,
  //         name: cuisine.label,
  //         priority: 999,
  //         restaurantCount: 0,
  //         offersCount: 0,
  //         isGlobal: true // Assume global for clicked categories
  //       }
  //     })
  //     .filter(Boolean) as typeof categoriesFromMeta

  //   // Combine both lists
  //   const allCategories = [...categoriesFromMeta, ...clickedCategoriesNotInMeta]

  //   return allCategories
  //     .filter((category) => {
  //       if (category.isGlobal) return true
  //       return filterState.selectedLocationId && filterState.selectedLocationId !== 'all'
  //     })
  //     .filter((category) => {
  //       return loadedCategories.has(category.id)
  //     })
  //     .sort((a: any, b: any) => {
  //       if (clickedCategoryId === a.id && clickedCategoryId !== b.id) return -1
  //       if (clickedCategoryId === b.id && clickedCategoryId !== a.id) return 1

  //       const priorityA = a.priority ?? 999
  //       const priorityB = b.priority ?? 999
  //       if (priorityA !== priorityB) {
  //         return priorityA - priorityB
  //       }
  //       if (b.offersCount !== a.offersCount) {
  //         return b.offersCount - a.offersCount
  //       }
  //       return a.name.localeCompare(b.name)
  //     })
  // }, [metaState.categories, metaState.categoriesLoading, metaState.cuisineTypes, filterState.selectedLocationId, filterState.selectedCuisineIds, loadedCategories, clickedCategoryId])

  // const hasFilters = useMemo(() => {
  //   return !!(
  //     filterState.selectedLocationId ||
  //     filterState.selectedCuisineIds.length > 0 ||
  //     filterState.selectedDining.length > 0 ||
  //     filterState.selectedDayValues.length > 0 ||
  //     filterState.selectedMealTimes.length > 0 ||
  //     debouncedSearchTerm
  //   )
  // }, [
  //   filterState.selectedLocationId,
  //   filterState.selectedCuisineIds.length,
  //   filterState.selectedDining.length,
  //   filterState.selectedDayValues.length,
  //   filterState.selectedMealTimes.length,
  //   debouncedSearchTerm
  // ])

  // const otherCategoriesHaveData = useMemo(() => {
  //   return Object.keys(carouselVisibility).some(key =>
  //     key !== 'available-everywhere' &&
  //     carouselVisibility[key] === true
  //   )
  // }, [carouselVisibility])

  // const selectedArea = useMemo(() => {
  //   return metaState.areas.find(area => area.value === filterState.selectedLocationId)
  // }, [metaState.areas, filterState.selectedLocationId])
  function buildFiltersPanel(compact: boolean) {
    const sectionLabel = cn(
      "font-semibold text-foreground",
      compact ? "mb-1.5 block text-xs" : "mb-2 block text-sm",
    );

    return (
      <div className={cn(compact ? "space-y-2" : "space-y-4 md:space-y-6")}>
        {(filterState.selectedMealTimes.length > 0 ||
          filterState.selectedCuisines.length > 0 ||
          filterState.selectedDays.length > 0 ||
          filterState.selectedDining.length > 0 ||
          filterState.maxDistanceMiles !==
          DEFAULT_MAP_DISTANCE_FILTER_SELECTION) && (
            <div
              className={cn(
                "flex flex-wrap items-center gap-2",
                compact ? "gap-1.5 pt-1" : "pt-2",
              )}
            >
              {filterState.selectedMealTimes.map((mealTime) => (
                <Badge
                  key={mealTime}
                  variant="secondary"
                  className={cn(
                    "bg-primary/10 text-primary border-primary/20",
                    compact && "max-w-[11rem] truncate py-0 text-[10px]",
                  )}
                >
                  {mealTime}
                </Badge>
              ))}
              {filterState.selectedCuisines.map((cuisine) => (
                <Badge
                  key={cuisine}
                  variant="secondary"
                  className={cn(
                    "bg-primary/10 text-primary border-primary/20",
                    compact && "max-w-[9rem] truncate py-0 text-[10px]",
                  )}
                >
                  {cuisine}
                </Badge>
              ))}
              {filterState.selectedDays.map((day) => (
                <Badge
                  key={day}
                  variant="secondary"
                  className="bg-primary/10 text-primary border-primary/20"
                >
                  {day}
                </Badge>
              ))}
              {filterState.selectedDining.map((dining) => (
                <Badge
                  key={dining}
                  variant="secondary"
                  className="bg-primary/10 text-primary border-primary/20"
                >
                  {dining === "dine-in" ? "Dine In" : "Takeaway"}
                </Badge>
              ))}
              {filterState.maxDistanceMiles !==
                RESTAURANT_DISTANCE_FILTER_ALL && (
                  <Badge
                    variant="secondary"
                    className="bg-primary/10 text-primary border-primary/20"
                  >
                    Within {filterState.maxDistanceMiles} mi
                  </Badge>
                )}
            </div>
          )}

        <div
          className={cn(
            compact ? "space-y-3 pb-1 pt-2" : "space-y-4 pb-4 pt-4 md:pt-5",
          )}
        >
          <div>
            <span className={sectionLabel}>Days Available</span>
            <div className={cn("flex flex-wrap gap-2", compact && "gap-1.5")}>
              {DAYS_AVAILABLE.map((day) => (
                <Button
                  key={day.value}
                  type="button"
                  variant={
                    filterState.selectedDayValues.includes(day.value)
                      ? "default"
                      : "outline"
                  }
                  size="sm"
                  onClick={() => toggleDay(day.value, day.label)}
                  className={cn(
                    filterState.selectedDayValues.includes(day.value)
                      ? "bg-primary hover:bg-primary/90 text-white rounded-2xl"
                      : "rounded-2xl",
                    compact && "h-8 px-2.5 text-xs",
                  )}
                >
                  {day.label}
                </Button>
              ))}
            </div>
          </div>

          <div>
            <span className={sectionLabel}>Dine In or Out</span>
            <div className={cn("grid grid-cols-2 gap-2", compact && "gap-1.5")}>
              <Button
                type="button"
                variant={
                  filterState.selectedDining.includes("dine-in")
                    ? "default"
                    : "outline"
                }
                onClick={() => toggleDining("dine-in")}
                className={cn(
                  filterState.selectedDining.includes("dine-in")
                    ? "rounded-2xl bg-primary text-white hover:bg-primary/90"
                    : "rounded-2xl",
                  compact && "h-9 text-xs",
                )}
              >
                Dine In
              </Button>
              <Button
                type="button"
                variant={
                  filterState.selectedDining.includes("takeaway")
                    ? "default"
                    : "outline"
                }
                onClick={() => toggleDining("takeaway")}
                className={cn(
                  filterState.selectedDining.includes("takeaway")
                    ? "rounded-2xl bg-primary text-white hover:bg-primary/90"
                    : "rounded-2xl ",
                  compact && "h-9 text-xs",
                )}
              >
                Takeaway
              </Button>
            </div>
          </div>

          <div>
            <span className={sectionLabel}>Meal Time</span>
            <div className={cn("flex flex-col gap-2", compact && "gap-1.5")}>
              {MEAL_TIMES.map((mealTime) => (
                <Button
                  key={mealTime}
                  type="button"
                  variant={
                    filterState.selectedMealTimes.includes(mealTime)
                      ? "default"
                      : "outline"
                  }
                  size="sm"
                  onClick={() => toggleMealTime(mealTime)}
                  className={cn(
                    filterState.selectedMealTimes.includes(mealTime)
                      ? "rounded-2xl bg-primary text-white hover:bg-primary/90"
                      : "rounded-2xl",
                    compact
                      ? "h-auto justify-start py-1.5 text-left text-[11px] leading-snug"
                      : "",
                  )}
                >
                  {mealTime}
                </Button>
              ))}
            </div>
          </div>

          <div>
            <span className={sectionLabel}>Distance from you</span>
            {!compact && (
              <p className="text-muted-foreground mb-2 text-xs">
                Uses your shared location on the map when available; otherwise
                the default map area ({DEFAULT_MAP_LOCATION_LABEL}).
              </p>
            )}
            <div className={cn("flex flex-wrap gap-2", compact && "gap-1.5")}>
              <Button
                type="button"
                variant={
                  filterState.maxDistanceMiles === RESTAURANT_DISTANCE_FILTER_ALL
                    ? "default"
                    : "outline"
                }
                size="sm"
                onClick={() =>
                  setMaxDistanceMiles(RESTAURANT_DISTANCE_FILTER_ALL)
                }
                className={cn(
                  filterState.maxDistanceMiles === RESTAURANT_DISTANCE_FILTER_ALL
                    ? "rounded-2xl bg-primary text-white hover:bg-primary/90"
                    : "rounded-2xl",
                  compact && "h-8 min-w-[2.75rem] px-2 text-xs",
                )}
              >
                All
              </Button>
              {RESTAURANT_DISTANCE_OPTIONS_MILES.map((miles) => (
                <Button
                  key={miles}
                  type="button"
                  variant={
                    filterState.maxDistanceMiles === miles
                      ? "default"
                      : "outline"
                  }
                  size="sm"
                  onClick={() => setMaxDistanceMiles(miles)}
                  className={cn(
                    filterState.maxDistanceMiles === miles
                      ? "rounded-2xl bg-primary text-white hover:bg-primary/90"
                      : "rounded-2xl",
                    compact && "h-8 min-w-[2.75rem] px-2 text-xs",
                  )}
                >
                  {miles} mi
                </Button>
              ))}
            </div>
          </div>

          <div className={cn("flex gap-2", compact ? "pt-1" : "pt-2")}>
            <Button
              type="button"
              onClick={() => {
                setUIState((prev) => ({ ...prev, showFilters: false }));
                clearScrollPosition();
                saveFilterState();
              }}
              className={cn(
                "flex-1 rounded-2xl bg-primary text-white hover:bg-primary/90",
                compact ? "h-9 text-sm" : "",
              )}
            >
              Apply Filters
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setFilterState({
                  searchTerm: "",
                  selectedCuisines: [],
                  selectedCuisineIds: [],
                  selectedDays: [],
                  selectedDayValues: [],
                  selectedDining: [],
                  selectedMealTimes: [],
                  maxDistanceMiles: DEFAULT_MAP_DISTANCE_FILTER_SELECTION,
                  listSort: DEFAULT_RESTAURANT_LIST_SORT,
                });
                clearScrollPosition();
                clearFilterState();
              }}
              className={cn("flex-1 rounded-2xl", compact ? "h-9 text-sm" : "")}
            >
              Reset
            </Button>
            {!compact && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() =>
                  setUIState((prev) => ({ ...prev, showFilters: false }))
                }
                className="flex-shrink-0"
              >
                ✕
              </Button>
            )}
          </div>
        </div>
      </div>
    );
  }

  const renderPostMapContent = () => (
    <>
      {shouldShowCarousels && (
        <div className="bg-[#FFFBF7] pb-6 md:block hidden" id="restaurant-list">
          <AuthCarouselList
            getAreaNames={getAreaNames}
            areas={metaState.areas}
            onNavigate={handleRestaurantNavigate}
            favorites={favorites}
            onHeartClick={handleHeartClick}
            searchTerm={debouncedSearchTerm}
            selectedCuisineIds={filterState.selectedCuisineIds}
            selectedDining={filterState.selectedDining}
            selectedDayValues={filterState.selectedDayValues}
            selectedMealTimes={filterState.selectedMealTimes}
          />
        </div>
      )}

      <section id="restaurant-list-section" className="px-4 py-8">
        <h2 className="text-2xl font-bold text-gray-900 mb-4">
          {sectionTitle}
        </h2>
        <div className="flex flex-col gap-4">
          {listErrorMessage && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              {listErrorMessage}
            </div>
          )}
          {listLoadingInitial &&
            !listErrorMessage &&
            restaurants.length === 0 && (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                {[1, 2, 3, 4, 5, 6].map((i) => (
                  <RestaurantCardSkeleton key={i} />
                ))}
              </div>
            )}
          {!listLoadingInitial && visibleRestaurants.length > 0 && (
            !isMobile && visibleRestaurants.length >= MAP_LIST_VIRTUAL_THRESHOLD ? (
              <MapRestaurantsVirtualList
                restaurants={visibleRestaurants}
                favorites={favorites}
                favoritesLoading={favoritesLoading}
                onNavigate={(segment) => {
                  void handleRestaurantNavigate(segment);
                }}
                onHeartClick={handleHeartClick}
              />
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                {visibleRestaurants.map((restaurant) => {
                  const offers =
                    restaurant.offers?.map((offer) => {
                      const weeklyAvailability = getOfferWeeklyAvailability(offer);
                      return {
                        discount: offer.title,
                        unlimited: !offer.totalCodes,
                        remainingCount:
                          !weeklyAvailability && offer.totalCodes
                            ? offer.totalCodes - (offer.codesRedeemed || 0)
                            : undefined,
                        weeklyAvailability,
                      };
                    }) || [];
                  const heroOffer = offers[0];

                  return (
                    <div
                      key={restaurant.id}
                      onClick={() =>
                        handleRestaurantNavigate(
                          restaurant.slug?.trim() || restaurant.id,
                        )
                      }
                      className="w-full"
                    >
                      <div className="w-full">
                        <div className="bg-white rounded-lg shadow-sm hover:shadow-md transition-shadow overflow-hidden border border-gray-100 cursor-pointer">
                          <div className="relative h-[130px] w-full overflow-hidden">
                            <Image
                              src={restaurant.imageUrl || "/placeholder.svg"}
                              alt={restaurant.name}
                              fill
                              className="object-cover"
                              loading="lazy"
                              quality={75}
                              sizes="(max-width: 768px) 100vw, (max-width: 1024px) 50vw, 33vw"
                            />

                            <div className="absolute top-2 left-0 flex items-stretch">
                              <div className="bg-[#eb221c] text-white font-semibold text-xs px-2 py-1">
                                {/* {offers[0].discount} */}
                                {heroOffer?.discount}
                              </div>
                              {/* {!offers[0].unlimited && offers[0].remainingCount && offers[0].remainingCount > 0 && (
                            <div className="bg-white text-[#eb221c] font-medium text-xs px-2 py-1">
                              {offers[0].remainingCount} left!
                            </div>
                          )} */}
                              {heroOffer?.weeklyAvailability ? (
                                <div className="bg-white px-2 py-1 flex items-center">
                                  <WeeklyAvailabilityBadge availability={heroOffer.weeklyAvailability} variant="text" />
                                </div>
                              ) : !heroOffer?.unlimited &&
                                (heroOffer?.remainingCount &&
                                  heroOffer.remainingCount > 0 ? (
                                  <div className="bg-white text-[#eb221c] font-medium text-xs px-2 py-1">
                                    {heroOffer.remainingCount} left!
                                  </div>
                                ) : (
                                  <div className="bg-white text-gray-500 font-medium text-xs px-2 py-1">
                                    More coming soon
                                  </div>
                                ))}
                            </div>
                          </div>

                          <div className="p-3 space-y-1.5 relative">
                            <div className="flex items-start justify-between">
                              <h3 className="font-semibold text-gray-900 text-sm line-clamp-1 flex-1 pr-2">
                                {restaurant.name}
                              </h3>
                              {/* Line ~1119 ke aas paas - Update heart button */}
                              <button
                                className={`transition-colors flex-shrink-0 ${favorites.has(restaurant.id)
                                    ? "text-[#eb221c]"
                                    : "text-gray-300 hover:text-[#eb221c]"
                                  }`}
                                onClick={(e) => {
                                  e.preventDefault();
                                  handleHeartClick(e, restaurant.id, restaurant.name);
                                }}
                                disabled={favoritesLoading.has(restaurant.id)} // ✅ Disable during loading
                                aria-label={
                                  favorites.has(restaurant.id)
                                    ? "Remove from favourites"
                                    : "Add to favourites"
                                }
                              >
                                {favoritesLoading.has(restaurant.id) ? (
                                  // ✅ Loading spinner
                                  <svg
                                    className="animate-spin h-4 w-4 text-[#eb221c]"
                                    xmlns="http://www.w3.org/2000/svg"
                                    fill="none"
                                    viewBox="0 0 24 24"
                                  >
                                    <circle
                                      className="opacity-25"
                                      cx="12"
                                      cy="12"
                                      r="10"
                                      stroke="currentColor"
                                      strokeWidth="4"
                                    />
                                    <path
                                      className="opacity-75"
                                      fill="currentColor"
                                      d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                                    />
                                  </svg>
                                ) : (
                                  <Heart
                                    className={`h-4 w-4 ${favorites.has(restaurant.id)
                                        ? "fill-[#eb221c]"
                                        : ""
                                      }`}
                                  />
                                )}
                              </button>
                            </div>

                            <p className="text-gray-500 text-xs flex items-center gap-1">
                              <span className="inline-block w-3 h-3 text-gray-400">
                                <svg
                                  viewBox="0 0 24 24"
                                  fill="none"
                                  stroke="currentColor"
                                  strokeWidth="2"
                                >
                                  <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" />
                                  <circle cx="12" cy="10" r="3" />
                                </svg>
                              </span>
                              {restaurant.city}
                              <span className="text-gray-400">·</span>
                              {restaurant.zipCode}
                              {restaurant.distanceMiles !== undefined && (
                                <>
                                  <span className="text-gray-400">·</span>
                                  <span className="font-medium text-gray-700">{restaurant.distanceMiles} mi</span>
                                </>
                              )}
                            </p>

                            {/* <div className="overflow-x-auto scrollbar-hide -mx-3 px-3">
                          <div className="flex items-center gap-1.5">
                            {offers.map((offer, index) => (
                              
                              <div
                                key={index}
                                className="flex-shrink-0 flex items-center gap-1 bg-gray-50 border border-gray-200 rounded px-2 py-1"
                              >
                                <Tag className="h-2.5 w-2.5 text-[#eb221c]" />
                                <span className="text-[10px] font-medium text-gray-700 whitespace-nowrap">{offer.discount}</span>
                                {!offer.unlimited && offer.remainingCount && offer.remainingCount > 0 && (
                                  <span className="text-[10px] text-gray-400 whitespace-nowrap">
                                    {offer.remainingCount} left
                                  </span>
                                )}
                              </div>
                            ))}
                          </div>
                        </div> */}
                            <div className="overflow-x-auto scrollbar-hide -mx-3 px-3">
                              <div className="flex items-center gap-1.5">
                                {offers.map((offer, index) => {
                                  const isComingSoon =
                                    !offer.unlimited &&
                                    (typeof offer.remainingCount !== "number" ||
                                      offer.remainingCount <= 0);

                                  return (
                                    <div
                                      key={index}
                                      className="flex-shrink-0 flex items-center gap-1 bg-gray-50 border border-gray-200 rounded px-2 py-1"
                                    >
                                      <Tag className="h-2.5 w-2.5 text-[#eb221c]" />
                                      <span className="text-[10px] font-medium text-gray-700 whitespace-nowrap">
                                        {offer.discount}
                                      </span>
                                      {offer.weeklyAvailability ? (
                                        <WeeklyAvailabilityBadge
                                          availability={offer.weeklyAvailability}
                                          variant="text"
                                          className="text-[10px]"
                                        />
                                      ) : !offer.unlimited &&
                                        (offer.remainingCount &&
                                          offer.remainingCount > 0 ? (
                                          <span className="text-[10px] text-gray-400 whitespace-nowrap">
                                            {offer.remainingCount} left
                                          </span>
                                        ) : (
                                          <span className="text-[10px] text-orange-500 whitespace-nowrap">
                                            More coming soon
                                          </span>
                                        ))}
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )
          )}
          {!listLoadingInitial &&
            !listErrorMessage &&
            hasFilters &&
            visibleRestaurants.length === 0 && (
              <div className="w-full">
                <div className="rounded-2xl border border-dashed border-[#DC3545]/30 bg-white p-6 text-center shadow-sm">
                  <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-[#DC3545]/10 text-[#DC3545]">
                    <Search className="h-6 w-6" />
                  </div>
                  <h3 className="text-lg font-semibold text-gray-900">
                    No matches found
                  </h3>
                  <p className="mt-1 text-sm text-gray-600">
                    Try changing your search or clearing a filter.
                  </p>
                  <div className="mt-4 flex justify-center">
                    <Button
                      variant="outline"
                      onClick={() => {
                        setFilterState({
                          searchTerm: "",
                          selectedCuisines: [],
                          selectedCuisineIds: [],
                          selectedDays: [],
                          selectedDayValues: [],
                          selectedDining: [],
                          selectedMealTimes: [],
                          maxDistanceMiles:
                            DEFAULT_MAP_DISTANCE_FILTER_SELECTION,
                          listSort: DEFAULT_RESTAURANT_LIST_SORT,
                        });
                        clearScrollPosition();
                        clearFilterState();
                      }}
                      className="rounded-full"
                    >
                      Clear filters
                    </Button>
                  </div>
                </div>
              </div>
            )}
          {!listLoadingInitial &&
            !listErrorMessage &&
            !hasFilters &&
            visibleRestaurants.length === 0 && (
              <div className="w-full">
                <div className="rounded-2xl border border-dashed border-gray-300 bg-white p-6 text-center shadow-sm">
                  <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-gray-100 text-gray-500">
                    <MapPin className="h-6 w-6" />
                  </div>
                  <h3 className="text-lg font-semibold text-gray-900">
                    No restaurants in this area
                  </h3>
                  <p className="mt-1 text-sm text-gray-600">
                    Try zooming out or panning the map to a different location.
                  </p>
                </div>
              </div>
            )}
        </div>
      </section>
    </>
  );

  return (
    <>
      <main className="min-h-screen bg-[#FFFBF7] pb-20 max-md:min-h-[100dvh] max-md:pb-0">
        <section className="z-30 border-b border-gray-100 bg-white py-8 md:sticky md:top-16 max-md:fixed max-md:top-16 max-md:left-0 max-md:right-0 max-md:z-[40] max-md:border-0 max-md:bg-transparent max-md:py-3 max-md:shadow-none max-md:pt-[max(0.75rem,env(safe-area-inset-top))]">
          <div>
            <div className="container mx-auto px-4">
              <div className="mx-auto max-w-2xl space-y-4 max-md:max-w-none max-md:space-y-2">
                <div className="flex flex-wrap items-center gap-3 max-md:flex-col max-md:items-stretch">
                  <div className="relative min-w-[200px] w-full flex-1 max-md:min-w-0">
                    <Search className="absolute left-4 top-1/2 transform -translate-y-1/2 text-[#DC3545] w-5 h-5" />
                    <Input
                      type="text"
                      placeholder="Search restaurant/food type"
                      value={filterState.searchTerm}
                      onChange={handleSearchChange}
                      className="w-full pl-10 pr-4 py-6 text-base border-gray-200 rounded-xl focus:ring-2 focus:ring-[#DC3545] focus:border-transparent max-md:bg-white max-md:shadow-md max-md:transition-colors max-md:hover:border-[#DC3545]/40 max-md:hover:bg-gray-50"
                    />
                    {filterState.searchTerm && (
                      <button
                        onClick={() => {
                          setFilterState((prev) => ({
                            ...prev,
                            searchTerm: "",
                          }));
                          clearFilterState();
                        }}
                        className="absolute right-4 top-1/2 transform -translate-y-1/2 text-gray-400 hover:text-gray-600 transition-colors"
                        aria-label="Clear search"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    )}
                  </div>

                  <div className="flex w-full min-w-0 flex-wrap items-center gap-3 md:contents max-md:flex-nowrap max-md:gap-2">
                    <Select
                      value={filterState.listSort}
                      onValueChange={(v) =>
                        setFilterState((prev) => ({
                          ...prev,
                          listSort: v as RestaurantListSort,
                        }))
                      }
                    >
                      <SelectTrigger
                        aria-label="Sort restaurants"
                        className="h-auto w-[152px] shrink-0 gap-2 rounded-xl border border-gray-200 px-3 py-3 text-[#DC3545] hover:border-[#DC3545] focus:ring-[#DC3545] max-md:min-w-0 max-md:flex-1 max-md:bg-white max-md:shadow-md max-md:transition-colors max-md:hover:border-[#DC3545]/40 max-md:hover:bg-gray-50"
                      >
                        <ArrowDownWideNarrow className="h-5 w-5 shrink-0" />
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="z-[80]">
                        <SelectItem value="closest">Closest</SelectItem>
                      </SelectContent>
                    </Select>

                    <div className="contents md:contents">
                      <div className="contents md:hidden">
                        <Popover
                          open={uiState.showFilters && isNarrowViewport}
                          onOpenChange={(open) =>
                            setUIState((prev) => ({
                              ...prev,
                              showFilters: open,
                            }))
                          }
                        >
                          <PopoverTrigger asChild>
                            <Button
                              type="button"
                              variant="outline"
                              aria-label={
                                hasFilters
                                  ? "Filters (filters applied)"
                                  : "Filters"
                              }
                              aria-expanded={uiState.showFilters}
                              className="relative flex h-full min-w-0 flex-1 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-gray-200 bg-white px-4 py-3 shadow-md transition-colors hover:border-[#DC3545]/40 hover:bg-gray-50 max-md:flex-1 md:hidden"
                            >
                              {hasFilters && (
                                <span
                                  className="pointer-events-none absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-[#DC3545] ring-2 ring-white"
                                  aria-hidden
                                />
                              )}
                              <SlidersHorizontal className="h-5 w-5 text-[#DC3545]" />
                              <span className="font-medium text-[#DC3545]">
                                Filters
                              </span>
                            </Button>
                          </PopoverTrigger>
                          <PopoverContent
                            align="end"
                            side="bottom"
                            sideOffset={10}
                            className="z-[85] w-[min(calc(100vw-1rem),18.5rem)] max-h-[min(74dvh,26rem)] overflow-y-auto border border-gray-200 bg-[#FFFBF7] p-3 shadow-lg md:hidden"
                            onOpenAutoFocus={(e) => e.preventDefault()}
                          >
                            {buildFiltersPanel(true)}
                          </PopoverContent>
                        </Popover>
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() =>
                          setUIState((prev) => ({
                            ...prev,
                            showFilters: !prev.showFilters,
                          }))
                        }
                        aria-label={
                          hasFilters ? "Filters (filters applied)" : "Filters"
                        }
                        aria-expanded={uiState.showFilters}
                        className="relative hidden h-auto shrink-0 items-center justify-center gap-1.5 rounded-xl border border-gray-200 px-4 py-3 transition-colors hover:border-[#DC3545] md:inline-flex md:w-[152px]"
                      >
                        {hasFilters && (
                          <span
                            className="pointer-events-none absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-[#DC3545] ring-2 ring-white"
                            aria-hidden
                          />
                        )}
                        <SlidersHorizontal className="h-5 w-5 text-[#DC3545]" />
                        <span className="font-medium text-[#DC3545]">
                          Filters
                        </span>
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {uiState.showFilters && (
          <div className="hidden border-b border-gray-100 bg-white px-4 pb-6 md:block">
            {buildFiltersPanel(false)}
          </div>
        )}

        <section
          className="w-full border-b border-gray-100 bg-[#FFFBF7] py-4 sm:py-5 md:py-6 max-md:fixed max-md:inset-0 max-md:z-0 max-md:border-0 max-md:bg-transparent max-md:p-0 max-md:py-0"
          aria-label="Map near you"
        >
          <div className="mx-auto flex h-full w-full max-w-6xl flex-col px-4 max-md:h-full max-md:max-w-none max-md:px-0">
            <div className="mb-2 flex items-center justify-between gap-2 sm:mb-3 max-md:hidden">
              <h2 className="text-sm font-semibold text-gray-900 sm:text-base">
                Explore nearby
              </h2>
              <span className="hidden text-xs text-gray-500 sm:inline">
                Pan, zoom, or click to search from a point
              </span>
            </div>
            <div className="relative z-0 isolate h-[min(38vh,240px)] min-h-[200px] overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm ring-1 ring-black/[0.04] sm:h-64 sm:min-h-[240px] md:h-72 lg:h-80 max-md:h-full max-md:min-h-0 max-md:flex-1 max-md:rounded-none max-md:border-0 max-md:ring-0 max-md:shadow-none">
              <UserLocationMap
                className="min-h-0 max-md:h-full"
                isInteractionLocked={filtersHydrated && isRestaurantsFetching}
                onViewDeal={handleRestaurantNavigate}
                restaurants={mapRestaurantMarkers}
                onVisibleRestaurantsChange={(ids) => setMapFilteredRestaurantIds(ids)}
              />
            </div>
            <p className="mt-2 text-center text-[11px] leading-snug text-gray-500 sm:text-left sm:text-xs max-md:hidden">
              {isUserLocationShared
                ? "Showing restaurants near the pin. Tap the map to move it."
                : `Showing restaurants around ${DEFAULT_MAP_LOCATION_LABEL}. Tap the map to pick a spot.`}
            </p>
          </div>
        </section>

        {!isMobile && renderPostMapContent()}

        {isMobile && (
          <Drawer
            open={!uiState.selectedRestaurantIdForDeal}
            onOpenChange={() => undefined}
            dismissible={false}
            modal={false}
            shouldScaleBackground={false}
            noBodyStyles
            snapPoints={[
              MOBILE_RESTAURANTS_DRAWER_PEEK,
              MOBILE_RESTAURANTS_DRAWER_EXPANDED,
            ]}
            activeSnapPoint={mobileDrawerSnap}
            setActiveSnapPoint={setMobileDrawerSnap}
          >
            <DrawerContent className="border-[#FFFBF7] bg-[#FFFBF7] p-0 pb-16 [&>div:first-child]:bg-gray-400/80 z-[9999]">
              <div className="flex max-h-[calc(90dvh-1.5rem)] flex-col overflow-hidden">
                <p className="sr-only">
                  Restaurant list, cuisines and carousels. Drag the handle up
                  for more.
                </p>
                <div
                  ref={mobileDrawerScrollRef}
                  className={
                    isMobileDrawerExpandedForInnerScroll
                      ? "min-h-0 flex-1 overflow-y-auto overscroll-contain pb-[calc(1rem+env(safe-area-inset-bottom))]"
                      : "min-h-0 flex-1 overflow-y-hidden overscroll-none pb-[calc(1rem+env(safe-area-inset-bottom))]"
                  }
                  {...(isMobileDrawerExpandedForInnerScroll
                    ? { "data-vaul-no-drag": true }
                    : {})}
                >
                  {renderPostMapContent()}
                </div>
              </div>
            </DrawerContent>
          </Drawer>
        )}
        {uiState.selectedRestaurantIdForDeal && (
          <Dialog
            open={!!uiState.selectedRestaurantIdForDeal}
            onOpenChange={(open) => {
              if (!open) {
                setUIState((prev) => ({ ...prev, selectedRestaurantIdForDeal: null }));
              }
            }}
          >
            <DialogContent className="max-w-xl w-[95vw] sm:w-[90vw] md:w-full p-0 overflow-hidden bg-transparent border-0 shadow-none max-h-[90vh] flex flex-col [&>button]:hidden sm:rounded-2xl">
              <RestaurantPageClient 
                routeParam={uiState.selectedRestaurantIdForDeal} 
                isModal={true} 
                onClose={() => setUIState((prev) => ({ ...prev, selectedRestaurantIdForDeal: null }))}
              />
            </DialogContent>
          </Dialog>
        )}
      </main>
    </>
  );
}
