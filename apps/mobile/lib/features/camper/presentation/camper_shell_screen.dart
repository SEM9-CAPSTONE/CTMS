import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import 'package:mobile/core/theme/app_colors.dart';
import '../../terms/presentation/widgets/terms_reconsent_dialog.dart';
import 'widgets/camper_sidebar.dart';

/// Navigation frame for the Camper role with responsive Sidebar and BottomNavigationBar.
/// Mirrors Web design: White surface, border #DFE8DF, black text, green active buttons.
class CamperShellScreen extends StatelessWidget {
  const CamperShellScreen({super.key, required this.navigationShell});

  final StatefulNavigationShell navigationShell;

  static const _destinations = [
    NavigationDestination(
      icon: Icon(Icons.dashboard_outlined),
      selectedIcon: Icon(Icons.dashboard_rounded),
      label: 'Tổng quan',
    ),
    NavigationDestination(
      icon: Icon(Icons.explore_outlined),
      selectedIcon: Icon(Icons.explore_rounded),
      label: 'Khám phá',
    ),
    NavigationDestination(
      icon: Icon(Icons.hiking_outlined),
      selectedIcon: Icon(Icons.hiking_rounded),
      label: 'Chuyến đi',
    ),
    NavigationDestination(
      icon: Icon(Icons.smart_toy_outlined),
      selectedIcon: Icon(Icons.smart_toy_rounded),
      label: 'Trợ lý AI',
    ),
    NavigationDestination(
      icon: Icon(Icons.person_outline),
      selectedIcon: Icon(Icons.person_rounded),
      label: 'Hồ sơ',
    ),
  ];

  @override
  Widget build(BuildContext context) {
    final isWide = MediaQuery.sizeOf(context).width >= 900;
    final hideChatNavigation =
        navigationShell.currentIndex == 3 &&
        MediaQuery.viewInsetsOf(context).bottom > 0;

    if (isWide) {
      return TermsReconsentGate(
        child: Scaffold(
          body: Row(
            children: [
              CamperSidebar(
                currentIndex: navigationShell.currentIndex,
                onSelectIndex: (index) => navigationShell.goBranch(
                  index,
                  initialLocation: index == navigationShell.currentIndex,
                ),
              ),
              Expanded(child: navigationShell),
            ],
          ),
        ),
      );
    }

    return TermsReconsentGate(
      child: Scaffold(
        drawer: CamperSidebar(
          currentIndex: navigationShell.currentIndex,
          onSelectIndex: (index) => navigationShell.goBranch(
            index,
            initialLocation: index == navigationShell.currentIndex,
          ),
          isDrawer: true,
        ),
        body: navigationShell,
        bottomNavigationBar: hideChatNavigation
            ? null
            : Container(
                decoration: const BoxDecoration(
                  color: AppColors.brandPrimary,
                  border: Border(
                    top: BorderSide(color: Color(0xFF0F2E1C), width: 1),
                  ),
                  boxShadow: [
                    BoxShadow(
                      color: Color(0x33164027),
                      blurRadius: 10,
                      offset: Offset(0, -2),
                    ),
                  ],
                ),
                child: SafeArea(
                  top: false,
                  child: NavigationBar(
                    selectedIndex: navigationShell.currentIndex,
                    onDestinationSelected: (index) => navigationShell.goBranch(
                      index,
                      initialLocation: index == navigationShell.currentIndex,
                    ),
                    destinations: _destinations,
                  ),
                ),
              ),
      ),
    );
  }
}
