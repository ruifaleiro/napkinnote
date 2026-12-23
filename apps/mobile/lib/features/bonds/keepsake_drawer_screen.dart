import 'package:flutter/material.dart';
import 'package:flutter_svg/flutter_svg.dart';
import '../../core/models/napkin_models.dart';
import '../../core/state/app_controller.dart';
import '../../core/theme/napkin_theme.dart';
import '../../core/widgets/napkin_paper_card.dart';

enum _DrawerFilter { all, romance, friendship, casual, family }

/// A Gavetinha de Recadinhos (ADR-011):
/// Guarda localmente (com armazenamento seguro no aparelho) os guardanapos especiais dos seus Laços,
/// com busca instantânea por texto/apelido e filtros por tipo.
/// Respeita a efemeridade do Círculo (não quebra expiração de recados temporários).
class KeepsakeDrawerScreen extends StatefulWidget {
  const KeepsakeDrawerScreen({super.key, required this.controller});

  final NapkinAppController controller;

  @override
  State<KeepsakeDrawerScreen> createState() => _KeepsakeDrawerScreenState();
}

class _KeepsakeDrawerScreenState extends State<KeepsakeDrawerScreen> {
  final TextEditingController _searchCtrl = TextEditingController();
  _DrawerFilter _filter = _DrawerFilter.all;

  @override
  void dispose() {
    _searchCtrl.dispose();
    super.dispose();
  }

  List<SavedDrawerNoteModel> _filteredNotes() {
    final query = _searchCtrl.text.trim().toLowerCase();
    return widget.controller.drawerNotes.where((note) {
      final matchesFilter = switch (_filter) {
        _DrawerFilter.all => true,
        _DrawerFilter.romance =>
          note.bondType == BondType.romance || note.category == NoteCategory.romance,
        _DrawerFilter.friendship =>
          note.bondType == BondType.friendship || note.category == NoteCategory.friendship,
        _DrawerFilter.casual =>
          note.bondType == BondType.casual || note.category == NoteCategory.flirt,
        _DrawerFilter.family => note.category == NoteCategory.family,
      };
      if (!matchesFilter) return false;
      if (query.isEmpty) return true;
      return note.body.toLowerCase().contains(query) ||
          note.peerNickname.toLowerCase().contains(query);
    }).toList(growable: false);
  }

  String _tagLabel(SavedDrawerNoteModel note) {
    final bondLabel = switch (note.bondType) {
      BondType.romance => 'Romance',
      BondType.friendship => 'Amizade',
      BondType.casual => 'Casual',
    };
    final catLabel = switch (note.category) {
      NoteCategory.friendship => 'Amizade',
      NoteCategory.family => 'Familiar',
      NoteCategory.flirt => 'Flerte',
      NoteCategory.romance => 'Romance',
    };
    return bondLabel == catLabel ? bondLabel : '$bondLabel • $catLabel';
  }

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: widget.controller,
      builder: (context, _) {
        final notes = _filteredNotes();
        return Scaffold(
          appBar: AppBar(title: const Text('Gavetinha de Recadinhos')),
          body: SingleChildScrollView(
            padding: const EdgeInsets.all(24),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  'Seus guardanapos guardados',
                  style: Theme.of(context).textTheme.headlineMedium,
                ),
                const SizedBox(height: 6),
                Text(
                  'Ficam salvos com segurança somente neste aparelho para você reler quando quiser.',
                  style: Theme.of(context).textTheme.bodyMedium,
                ),
                const SizedBox(height: 16),
                TextField(
                  controller: _searchCtrl,
                  onChanged: (_) => setState(() {}),
                  decoration: InputDecoration(
                    prefixIcon: const Icon(Icons.search_rounded),
                    suffixIcon: _searchCtrl.text.isNotEmpty
                        ? IconButton(
                            onPressed: () {
                              _searchCtrl.clear();
                              setState(() {});
                            },
                            icon: const Icon(Icons.close_rounded),
                          )
                        : null,
                    hintText: 'Buscar por palavra ou apelido...',
                    border: const OutlineInputBorder(),
                  ),
                ),
                const SizedBox(height: 12),
                SingleChildScrollView(
                  scrollDirection: Axis.horizontal,
                  child: Row(
                    children: [
                      _chip(_DrawerFilter.all, 'Todos (${widget.controller.drawerNotes.length})'),
                      const SizedBox(width: 8),
                      _chip(_DrawerFilter.romance, 'Romance'),
                      const SizedBox(width: 8),
                      _chip(_DrawerFilter.friendship, 'Amizade'),
                      const SizedBox(width: 8),
                      _chip(_DrawerFilter.family, 'Familiar'),
                      const SizedBox(width: 8),
                      _chip(_DrawerFilter.casual, 'Casuais'),
                    ],
                  ),
                ),
                const SizedBox(height: 18),
                if (notes.isEmpty) ...[
                  Center(child: SvgPicture.asset('assets/brand/Mel.svg', height: 96)),
                  const SizedBox(height: 12),
                  NapkinPaperCard(
                    text: widget.controller.drawerNotes.isEmpty
                        ? 'Sua gavetinha ainda está vazia. Abra um Laço e toque em “Guardar na gavetinha” nos recadinhos especiais.'
                        : 'Nenhum recadinho encontrado para essa busca.',
                    preferReadableFont: widget.controller.preferReadableNoteFont,
                  ),
                ] else
                  ...notes.map(
                    (note) => Container(
                      margin: const EdgeInsets.only(bottom: 14),
                      padding: const EdgeInsets.all(14),
                      decoration: BoxDecoration(
                        color: NapkinTheme.cardSurface,
                        borderRadius: BorderRadius.circular(NapkinTheme.cardRadius),
                        border: Border.all(color: const Color(0xFFE5D8CE)),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Row(
                            children: [
                              SvgPicture.asset(avatarAssetPath(note.peerAvatar), height: 34),
                              const SizedBox(width: 8),
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      note.peerNickname,
                                      style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 15),
                                    ),
                                    Text(
                                      '${_tagLabel(note)} • ${note.savedAtLabel}',
                                      style: Theme.of(context).textTheme.bodyMedium,
                                    ),
                                  ],
                                ),
                              ),
                              IconButton(
                                tooltip: 'Tirar da gavetinha',
                                onPressed: () =>
                                    widget.controller.removeNoteFromDrawer(note.messageId),
                                icon: const Icon(Icons.bookmark_remove_outlined,
                                    color: NapkinTheme.textMuted),
                              ),
                            ],
                          ),
                          const SizedBox(height: 10),
                          NapkinPaperCard(
                            text: note.body,
                            preferReadableFont: widget.controller.preferReadableNoteFont,
                          ),
                        ],
                      ),
                    ),
                  ),
              ],
            ),
          ),
        );
      },
    );
  }

  Widget _chip(_DrawerFilter value, String label) {
    return ChoiceChip(
      label: Text(label),
      selected: _filter == value,
      selectedColor: NapkinTheme.supportPeach,
      onSelected: (_) => setState(() => _filter = value),
    );
  }
}
